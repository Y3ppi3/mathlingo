// Исправления по аудиту первых ходов, в браузере на 375 и 1280 px.
//   U1 «Сборка интегралов» — фрагменты выбираются с клавиатуры (Tab, Enter,
//      Пробел), фокус не теряется, ошибка получает подсказку, собранное остаётся.
//   U2 «Падение производных» — проводка: неверный ответ — очки, пропуск — жизнь.
//   U3 «Щит интегратора» — одна фраза «заряд до урона» во вводной и на поле,
//      3 + 3 на 3-й и 4-й минутах держат удар 6.
//   U4 «Побег Гаусса-Жордана» — Умножить → R1 → 1/2, затем подсвечена 1/2.
//   U5 «Взлом: Эшелон» — токен сразу тратит ход, цель — 0 слева внизу.
//   U6 «Стрелка Судьбы» — пробное умножение (1, 1) → (2, 1), затем подпись
//      «Выполнено шагов / следующий шаг повернёт» до и после первого тика.
//   U7 «Империя базисов» — подписанный предпросмотр, «Снять · ещё один ход».
//   U8 «Вилка дождя» — подсказка на первом участке, сужение верха до 2; верх 0
//      — «ниже замера, поднимите»; после итога повтора подсказки нет.
//   U9 «Тормози по касательной» — пробный пример на уч. 3–4.
// Везде: без горизонтальной прокрутки, без ошибок JS и CSP; пробные примеры
// (U6, U9) не меняют прогресс. Телеметрия U6/U9 пишется с момента выбора
// уровня: выбор и пример не шлют ничего, level_start — один при первом
// попадании на поле, повтор примера ход раунда не трогает и старт не шлёт,
// уход из примера до поля — ни level_start, ни level_abandon.
//
// Стенд: python tests/e2e/local_stand.py (порт 8765), сборка уже в dist.
//   NODE_PATH=<puppeteer-core> CHROME_PATH=/usr/bin/chromium node tests/e2e/game-ux-first-moves.cjs
const path = require('node:path');
const {
    BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, apiFetch, reporter, captureGameEvents, settle, leaveViaSpa,
} = require('./lib.cjs');

const r = reporter('game-ux-first-moves');
const tid = (id) => `[data-testid="${id}"]`;
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `ux-${name}.png`), fullPage: true });
const text = (page) => page.evaluate(() => document.body.innerText);
const textOf = (page, sel) => page.$eval(sel, (e) => e.textContent).catch(() => null);
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function clickText(page, label, { exact = false } = {}) {
    const ok = await page.evaluate((label, exact) => {
        const b = [...document.querySelectorAll('button')].find((x) =>
            (exact ? x.textContent.trim() === label : x.textContent.includes(label)) && !x.disabled);
        if (b) b.click();
        return !!b;
    }, label, exact);
    if (!ok) throw new Error(`нет кнопки «${label}»`);
    await sleep(200);
}

/**
 * Открыть игру, выбрать уровень по названию, закрыть вводную (если есть).
 * reload: false — список уровней уже открыт (журнал событий отмечен до выбора).
 */
async function openLevel(page, gameId, levelTitle, introLabels, { reload = true } = {}) {
    if (reload) await page.goto(`${BASE}/games/${gameId}`, { waitUntil: 'networkidle0' });
    if (levelTitle) await clickText(page, levelTitle);
    await sleep(300);
    const reach = await introReach(page);
    for (const label of introLabels) {
        const has = await page.evaluate((l) => [...document.querySelectorAll('button')].some((b) => b.textContent.includes(l)), label);
        if (has) { await clickText(page, label); break; }
    }
    await sleep(200);
    return reach;
}

/**
 * Окно правил поверх поля: каждую его кнопку можно докрутить и нажать —
 * в точке её центра лежит она сама, а не обрезанный край или подвал.
 * (clickText жмёт через b.click() и недостижимость не заметил бы.)
 */
async function introReach(page) {
    return page.evaluate(() => {
        // Окно правил — RulesModal в портале (data-rules-overlay, z-[60]).
        const ov = document.querySelector('[data-rules-overlay]');
        if (!ov) return null;
        const bad = [];
        for (const b of ov.querySelectorAll('button')) {
            b.scrollIntoView({ block: 'center' });
            const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!hit || !b.contains(hit)) bad.push(b.textContent.trim().slice(0, 40));
        }
        const card = (ov.querySelector('[data-rules-root]') || ov.firstElementChild).getBoundingClientRect();
        ov.querySelectorAll('[data-rules-body]').forEach((b) => { b.scrollTop = 0; });
        return { ok: bad.length === 0, bad, card: `${Math.round(card.top)}…${Math.round(card.bottom)} при ${innerHeight}` };
    });
}

function reportReach(tag, key, reach) {
    r.ok(`${tag} ${key} окно правил: все кнопки достижимы (прокрутка, ничем не перекрыты)`,
        !!reach && reach.ok, JSON.stringify(reach));
}

async function checkLayout(page, tag, key) {
    const extra = await overflow(page);
    r.ok(`${tag} ${key} без горизонтальной прокрутки`, extra <= 0, `лишние ${extra} px`);
}

async function run(width, height, tag) {
    const browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    const issues = watch(page);
    const ev = captureGameEvents(page);
    const step = async (name, fn) => {
        try { await fn(); } catch (e) {
            r.ok(`${tag} ${name}: исключение`, false, String(e).slice(0, 300));
            await shot(page, `${tag}-${name}-error`).catch(() => {});
        }
    };
    try {
        await login(page, USERS.alice);

        // ── U1 «Сборка интегралов»: клавиатура ───────────────────────────
        await step('U1', async () => {
            await page.goto(`${BASE}/games/integral-builder`, { waitUntil: 'networkidle0' });
            await clickText(page, 'Начать игру', { exact: true });
            await page.waitForSelector('[data-piece-id]');
            const kinds = await page.$$eval('[data-piece-id]', (els) => els.map((e) => e.tagName));
            r.ok(`${tag} U1a фрагменты — кнопки`, kinds.length > 0 && kinds.every((k) => k === 'BUTTON'), kinds.join(','));

            // Tab от заголовка «Доступные фрагменты» — до первого фрагмента.
            await page.evaluate(() => {
                const h = [...document.querySelectorAll('h3')].find((x) => x.textContent.includes('Доступные'));
                h.setAttribute('tabindex', '-1'); h.focus();
            });
            await page.keyboard.press('Tab');
            const first = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
            r.ok(`${tag} U1b Tab приводит фокус на фрагмент`, /^Добавить «.+» в решение$/.test(first || ''), first);

            const total = await page.$$eval('button[aria-label^="Добавить"]', (els) => els.length);
            await page.keyboard.press('Enter');
            await sleep(150);
            const afterEnter = await page.evaluate(() => ({
                inSolution: document.querySelectorAll('button[aria-label^="Убрать"]').length,
                focus: document.activeElement?.getAttribute('aria-label'),
            }));
            r.ok(`${tag} U1c Enter добавляет фрагмент, фокус на соседнем`,
                afterEnter.inSolution === 1 && /^Добавить/.test(afterEnter.focus || ''), JSON.stringify(afterEnter));
            await page.keyboard.press('Space');
            await sleep(150);
            const afterSpace = await page.$$eval('button[aria-label^="Убрать"]', (els) => els.length);
            r.ok(`${tag} U1d Пробел добавляет фрагмент`, afterSpace === 2, String(afterSpace));
            for (let i = 2; i < total; i += 1) { await page.keyboard.press('Enter'); await sleep(120); }
            const onCheck = await page.evaluate(() => document.activeElement?.textContent.trim());
            r.ok(`${tag} U1e после последнего фрагмента фокус на «Проверить»`, onCheck === 'Проверить', onCheck);
            await shot(page, `${tag}-u1-keyboard`);
            await page.keyboard.press('Enter');                    // проверка — все фрагменты, лишние тоже
            await sleep(250);
            const fb = await page.$eval(tid('ib-feedback'), (e) => ({ tone: e.dataset.tone, t: e.textContent }));
            const kept = await page.$$eval('button[aria-label^="Убрать"]', (els) => els.length);
            r.ok(`${tag} U1f ошибка: конкретная подсказка, собранное на месте`,
                fb.tone === 'error' && /производная|не хватает|лишний/i.test(fb.t) && kept === total, `${fb.t} | собрано ${kept}/${total}`);
            // Видна = в окне И сверху ничего не лежит: точка в первой строке подсказки и
            // в центре «Проверить» должна попадать в сам элемент (раньше там был подвал сайта).
            const seen = await page.evaluate(() => {
                const on = (el, x, y) => { const hit = document.elementFromPoint(x, y); return !!hit && el.contains(hit); };
                const fb = document.querySelector('[data-testid="ib-feedback"]');
                const fr = fb.getBoundingClientRect();
                const check = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Проверить');
                const cr = check.getBoundingClientRect();
                return {
                    inView: fr.top >= 0 && fr.bottom <= window.innerHeight,
                    feedbackOnTop: on(fb, fr.left + fr.width / 2, fr.top + 8),
                    checkOnTop: on(check, cr.left + cr.width / 2, cr.top + cr.height / 2),
                };
            });
            r.ok(`${tag} U1h подсказка и «Проверить» видны и ничем не перекрыты`,
                seen.inView && seen.feedbackOnTop && seen.checkOnTop, JSON.stringify(seen));
            const header = await page.evaluate(() => {
                const pill = [...document.querySelectorAll('div')].find((d) => /^(Легкая|Средняя|Сложная)$/.test(d.textContent.trim()) && d.children.length === 0);
                const b = pill.getBoundingClientRect();
                let box = pill.parentElement; while (box && getComputedStyle(box).overflow === 'visible') box = box.parentElement;
                const c = box ? box.getBoundingClientRect() : { right: window.innerWidth };
                return { right: Math.round(b.right), limit: Math.round(Math.min(c.right, window.innerWidth)) };
            });
            r.ok(`${tag} U1i плашка сложности в шапке не обрезана`, header.right <= header.limit, JSON.stringify(header));
            await page.screenshot({ path: path.join(OUT, `ux-${tag}-u1-hint-viewport.png`) });
            await shot(page, `${tag}-u1-hint`);
            await checkLayout(page, tag, 'U1g');
        });

        // ── U2 «Падение производных»: правила в проводке ─────────────────
        await step('U2', async () => {
            await page.goto(`${BASE}/games/deriv-fall`, { waitUntil: 'networkidle0' });
            await page.waitForFunction(() => document.body.innerText.includes('Начать игру'), { timeout: 8000 });
            const t = await text(page);
            r.ok(`${tag} U2 вводная: неверный ответ — очки, жизнь — только за пропуск`,
                /Неверный ответ — −5 очков, жизни целы/.test(t) && /Жизнь снимает только пропуск/.test(t) && !/ошибка стоит одну/.test(t));
            await shot(page, `${tag}-u2-intro`);
        });

        // ── U3 «Щит интегратора» ────────────────────────────────────────
        await step('U3', async () => {
            await page.goto(`${BASE}/games/integrator_shield`, { waitUntil: 'networkidle0' });
            await clickText(page, 'Первый залп');
            const intro = await text(page);
            const rule = 'Заряд минуты удара успевает до урона';
            await clickText(page, 'Понятно, к щиту');
            const field = await textOf(page, tid('shield-charge-rule'));
            r.ok(`${tag} U3a одна фраза во вводной и на поле`, intro.includes(rule) && (field || '').includes(rule), field);
            await page.click('button[aria-label="Минута 3: поставить 3"]');
            await page.click('button[aria-label="Минута 4: поставить 3"]');
            await sleep(150);
            r.ok(`${tag} U3b 3 + 3 на 3-й и 4-й держат удар 6: «6→0»`, (await text(page)).includes('6→0'));
            await shot(page, `${tag}-u3-shield`);
            await checkLayout(page, tag, 'U3c');
        });

        // ── U4 «Побег Гаусса-Жордана» ───────────────────────────────────
        await step('U4', async () => {
            reportReach(tag, 'U4r', await openLevel(page, 'gauss_jordan', 'Разминка 2×2', ['Понятно, поехали']));
            const c1 = await textOf(page, tid('gj-coach'));
            await shot(page, `${tag}-u4-step1`);
            await clickText(page, 'Умножить', { exact: true });
            await clickText(page, 'R1', { exact: true });
            const active = await page.$eval(tid('gj-row-0'), (e) => ({ a: e.dataset.active, cells: e.querySelectorAll('[data-cell]').length }));
            await shot(page, `${tag}-u4-row`);
            await clickText(page, '1/2', { exact: true });
            const target = await page.$eval('[data-coach-target="true"]', (e) => e.textContent).catch(() => null);
            const c4 = await textOf(page, tid('gj-coach'));
            r.ok(`${tag} U4 Умножить → R1 (вся строка) → 1/2 → подсвечена 1/2 над второй единицей`,
                /«Умножить»/.test(c1 || '') && active.a === 'true' && active.cells === 4 && target === '1/2'
                && /Под первой единицей уже стоит 0/.test(c4 || ''), `${c1} | ${JSON.stringify(active)} | ${target}`);
            await shot(page, `${tag}-u4-next`);
            await checkLayout(page, tag, 'U4b');
        });

        // ── U5 «Взлом: Эшелон» ──────────────────────────────────────────
        await step('U5', async () => {
            await openLevel(page, 'breach_echelon', 'Первая ступень', ['Понятно, начинаем']);
            const note = await textOf(page, tid('breach-token-note'));
            const cell = await page.$eval('[data-target-cell="true"]', (e) => e.textContent).catch(() => null);
            const before = await text(page);
            await shot(page, `${tag}-u5-start`);
            await clickText(page, 'R2 −= R1', { exact: true });
            const after = await text(page);
            r.ok(`${tag} U5 подсказка «сразу тратит ход», цель — нижняя левая 1; ход потрачен сразу`,
                /сразу применяет/.test(note || '') && cell === '1' && /4 из 4/.test(before) && /3 из 4/.test(after)
                && !/скан/i.test(note || ''), `${note} | ${cell}`);
            await checkLayout(page, tag, 'U5b');
        });

        // ── U6 «Стрелка Судьбы»: пример + подпись ───────────────────────
        await step('U6', async () => {
            const progressBefore = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=eigen_arrow')).data);
            await page.goto(`${BASE}/games/eigen_arrow`, { waitUntil: 'networkidle0' });
            const atPick = ev.mark;                         // журнал — с момента выбора уровня
            reportReach(tag, 'U6r', await openLevel(page, null, 'Ось роста', ['Понятно, к пробному умножению', 'Понятно, поехали'], { reload: false }));
            await page.waitForSelector(tid('eigen-trial'));
            await settle(page);
            r.ok(`${tag} U6c0 выбор уровня и пример не отправили событий`, ev.since(atPick).length === 0, ev.since(atPick).join(','));
            await shot(page, `${tag}-u6-trial`);
            await page.click(tid('eigen-trial-multiply'));
            await sleep(150);
            const both = !!(await page.$(tid('eigen-trial-before'))) && (await textOf(page, tid('eigen-trial-after'))) === '(2, 1)';
            const fb = await textOf(page, tid('eigen-trial-feedback'));
            r.ok(`${tag} U6a обе стрелки и объяснение (1, 1) → (2, 1)`,
                both && /удвоилась/.test(fb || '') && /сохранилась/.test(fb || '') && /горизонтальную ось/.test(fb || ''));
            await shot(page, `${tag}-u6-trial-done`);
            await checkLayout(page, tag, 'U6b');
            await page.click(tid('eigen-trial-continue'));
            await sleep(200);
            await settle(page);
            r.ok(`${tag} U6c на поле — ровно один level_start`, ev.bounds(atPick).join(',') === 'level_start', ev.since(atPick).join(','));
            await clickText(page, 'Запустить судьбу');
            const h0 = await textOf(page, tid('eigen-hint'));
            await clickText(page, 'Тик');
            const h1 = await textOf(page, tid('eigen-hint'));
            r.ok(`${tag} U6d подпись до и после первого тика`,
                h0 === 'Выполнено шагов: 0. Следующий шаг повернёт стрелку на 18.4°.'
                && h1 === 'Выполнено шагов: 1. Следующий шаг повернёт стрелку на 12.5°.', `${h0} | ${h1}`);
            await shot(page, `${tag}-u6-tick`);
            await page.click('button[aria-label="Как играть"]');
            await page.waitForSelector(tid('eigen-trial-replay'));
            await page.click(tid('eigen-trial-replay'));
            await page.waitForSelector(tid('eigen-trial'));
            await page.click(tid('eigen-trial-skip'));
            await sleep(200);
            const ticks = await textOf(page, tid('eigen-ticks'));
            await settle(page);
            r.ok(`${tag} U6f повтор примера: шаг раунда на месте, второго level_start и abandon нет`,
                ticks === '1' && (await textOf(page, tid('eigen-hint'))) === h1
                && ev.bounds(atPick).join(',') === 'level_start', `шагов ${ticks} | ${ev.since(atPick).join(',')}`);
            const progressAfter = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=eigen_arrow')).data);
            r.ok(`${tag} U6e прогресс не изменился`, progressAfter === progressBefore);

            await page.goto(`${BASE}/games/eigen_arrow`, { waitUntil: 'networkidle0' });   // пример снова первым
            const atLeave = ev.mark;
            await openLevel(page, null, 'Ось роста', ['Понятно, к пробному умножению', 'Понятно, поехали'], { reload: false });
            await page.waitForSelector(tid('eigen-trial'));
            await leaveViaSpa(page);
            await settle(page);
            r.ok(`${tag} U6g уход из примера до поля — ни level_start, ни level_abandon`,
                ev.since(atLeave).length === 0, ev.since(atLeave).join(','));
        });

        // ── U7 «Империя базисов» ────────────────────────────────────────
        await step('U7', async () => {
            await page.goto(`${BASE}/games/basis_empire`, { waitUntil: 'networkidle0' });
            await clickText(page, 'Первая смена');
            await sleep(300);
            const go = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Понятно, к конвейеру')));
            if (go) await clickText(page, 'Понятно, к конвейеру');
            await clickText(page, 'Плавильня');
            const preview = await textOf(page, tid('basis-slot-preview'));
            await shot(page, `${tag}-u7-preview`);
            await checkLayout(page, tag, 'U7a');
            await clickText(page, 'сюда');
            const m1 = (await text(page)).match(/ХОДЫ\s*(\d+)\s*\/\s*(\d+)/i)?.slice(1).join('/');
            await clickText(page, 'Снять · ещё один ход');
            const m2 = (await text(page)).match(/ХОДЫ\s*(\d+)\s*\/\s*(\d+)/i)?.slice(1).join('/');
            r.ok(`${tag} U7b предпросмотр подписан, «Снять · ещё один ход»: 1/2 → 2/2`,
                /золото/.test(preview || '') && /кристаллы/.test(preview || '') && /эссенция/.test(preview || '')
                && m1 === '1/2' && m2 === '2/2', `${preview} | ${m1} → ${m2}`);
        });

        // ── U8 «Вилка дождя» ────────────────────────────────────────────
        await step('U8', async () => {
            await openLevel(page, 'rain_bracket', 'Первый ливень', ['Понятно, к прогнозу']);
            const c1 = await page.$eval(tid('rain-coach'), (e) => ({ s: e.dataset.step, t: e.textContent }));
            await shot(page, `${tag}-u8-coach`);
            await page.click('button[aria-label="0–2 ч: верхняя граница ниже"]');
            await sleep(150);
            const c2 = await page.$eval(tid('rain-coach'), (e) => ({ s: e.dataset.step, t: e.textContent }));
            r.ok(`${tag} U8 замеры 0 и 2 → вклад 0…4; одно ‹ — и пересчёт на месте`,
                c1.s === 'narrow' && /от 0 × 2 = 0 до 2 × 2 = 4 мм/.test(c1.t) && c2.s === 'done' && /0…4 мм/.test(c2.t),
                `${c1.s} → ${c2.s}`);
            await shot(page, `${tag}-u8-done`);
            await checkLayout(page, tag, 'U8b');

            // Верх ниже замера: 2 → 0 — подсказка объясняет и просит поднять.
            await page.click('button[aria-label="0–2 ч: верхняя граница ниже"]');
            await sleep(150);
            const c3 = await page.$eval(tid('rain-coach'), (e) => ({ s: e.dataset.step, t: e.textContent }));
            const upPulse = await page.$eval('button[aria-label="0–2 ч: верхняя граница выше"]', (e) => e.className.includes('animate-pulse'));
            r.ok(`${tag} U8c верх 0: «ниже замера», предложение поднять до 2, без «Пересчитано»`,
                c3.s === 'below' && /Сверху 0 — ниже замера/.test(c3.t) && /поднимите границу до 2/.test(c3.t)
                && !/Пересчитано/.test(c3.t) && upPulse, `${c3.s}: ${c3.t.slice(0, 120)}`);
            await shot(page, `${tag}-u8-below`);
            await page.click('button[aria-label="0–2 ч: верхняя граница выше"]');
            await sleep(150);
            const c4 = await page.$eval(tid('rain-coach'), (e) => e.dataset.step);
            r.ok(`${tag} U8d поднял до 2 — снова «Пересчитано» 0…4 мм`, c4 === 'done', c4);

            // Итог: повтор подсказки не предлагается, результат остаётся.
            await clickText(page, 'Понятно, дальше сам');
            await clickText(page, 'Пустить дождь');
            await settle(page);
            const resultBefore = await text(page);
            await page.click('button[aria-label="Как играть"]');
            await sleep(200);
            const replay = await page.$(tid('rain-coach-replay'));
            const after = await textOf(page, tid('rain-coach-after'));
            await shot(page, `${tag}-u8-result-intro`);
            await clickText(page, 'Понятно, к прогнозу');
            const resultAfter = await text(page);
            r.ok(`${tag} U8e на экране итога нет недоступного «Показать подсказку», итог сохранён`,
                !replay && /только на поле/.test(after || '') && /Ещё раз/.test(resultAfter) && resultAfter === resultBefore,
                `replay=${!!replay} | ${after}`);
        });

        // ── U9 «Тормози по касательной» ─────────────────────────────────
        await step('U9', async () => {
            const progressBefore = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=brake_line')).data);
            await page.goto(`${BASE}/games/brake_line`, { waitUntil: 'networkidle0' });
            const atPick = ev.mark;                         // журнал — с момента выбора трассы
            reportReach(tag, 'U9r', await openLevel(page, null, 'Одна шпилька', ['Понятно, к примеру', 'Понятно, поехали'], { reload: false }));
            await page.waitForSelector(tid('brake-trial'));
            await settle(page);
            r.ok(`${tag} U9c0 выбор трассы и пример не отправили событий`, ev.since(atPick).length === 0, ev.since(atPick).join(','));
            const p1 = await textOf(page, tid('brake-trial-problems'));
            await shot(page, `${tag}-u9-trial`);
            await page.click('button[aria-label="Участок 3: медленнее"]');
            await sleep(150);
            const fb = await page.$eval(tid('brake-trial-feedback'), (e) => ({ best: e.dataset.best, t: e.textContent }));
            r.ok(`${tag} U9a нарушение на уч. 4 видно в предпросмотре; 5 на уч. 3 его убирает`,
                /Участок 4: сброс с 6 до 3/.test(p1 || '') && fb.best === 'true' && !(await page.$(tid('brake-trial-problems'))), fb.t);
            await shot(page, `${tag}-u9-done`);
            await checkLayout(page, tag, 'U9b');
            await page.click(tid('brake-trial-continue'));
            await sleep(200);
            const planOf = () => page.$$eval('.font-mono.text-lg', (els) => els.map((e) => e.textContent).join(','));
            const plan = await planOf();
            await settle(page);
            r.ok(`${tag} U9c после примера — трасса с нетронутым планом, ровно один level_start`,
                !(await page.$(tid('brake-trial'))) && /^1(,1)+$/.test(plan) && ev.bounds(atPick).join(',') === 'level_start',
                `${plan} | ${ev.since(atPick).join(',')}`);
            await page.click('button[aria-label="Участок 1: быстрее"]');   // ход раунда
            await sleep(200);
            const moved = await planOf();
            await page.click('button[aria-label="Как играть"]');
            await page.waitForSelector(tid('brake-trial-replay'));
            await page.click(tid('brake-trial-replay'));
            await page.waitForSelector(tid('brake-trial'));
            await page.click(tid('brake-trial-skip'));
            await sleep(200);
            const kept = await planOf();
            await settle(page);
            r.ok(`${tag} U9e повтор примера: план раунда на месте, второго level_start и abandon нет`,
                moved !== plan && kept === moved && ev.bounds(atPick).join(',') === 'level_start',
                `${plan} → ${moved} → ${kept} | ${ev.since(atPick).join(',')}`);
            const progressAfter = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=brake_line')).data);
            r.ok(`${tag} U9d прогресс не изменился`, progressAfter === progressBefore);

            await page.goto(`${BASE}/games/brake_line`, { waitUntil: 'networkidle0' });   // пример снова первым
            const atLeave = ev.mark;
            await openLevel(page, null, 'Одна шпилька', ['Понятно, к примеру', 'Понятно, поехали'], { reload: false });
            await page.waitForSelector(tid('brake-trial'));
            await leaveViaSpa(page);
            await settle(page);
            r.ok(`${tag} U9f уход из примера до поля — ни level_start, ни level_abandon`,
                ev.since(atLeave).length === 0, ev.since(atLeave).join(','));
        });

        r.ok(`${tag} без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
            [...issues.errors, ...issues.csp].join(' | ').slice(0, 400));
    } catch (e) {
        r.ok(`${tag} исключение в прогоне`, false, String(e));
    } finally {
        await browser.close();
    }
}

(async () => {
    await run(375, 740, 'mobile');
    await run(1280, 900, 'desktop');
    r.finish();
    console.log(`скриншоты: ${OUT}`);
})();
