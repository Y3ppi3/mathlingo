// «Рецепт ранга»: пробный раунд перед обычным уровнем, в браузере на 375 px и
// 1280 px. Проверки: координаты в примере, ошибка (2, 0) с объяснением и
// повтором, верный ответ (0, 1) с ростом ранга, переход к обычному уровню,
// повтор через «Как играть», пропуск, отсутствие горизонтальной прокрутки на
// телефоне; прогресс игры на сервере не меняется. Телеметрия пишется с
// момента выбора рецепта: выбор и пример не шлют ничего, level_start — один
// раз при первом попадании на поле; повтор примера не трогает котёл и второй
// старт не шлёт; уход из примера до поля — ни level_start, ни level_abandon.
//
// Стенд: python tests/e2e/local_stand.py (порт 8765), сборка уже в dist.
//   NODE_PATH=<puppeteer-core> CHROME_PATH=/usr/bin/chromium node tests/e2e/rank-recipe-trial.cjs
const path = require('node:path');
const {
    BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, apiFetch, reporter, captureGameEvents, settle, leaveViaSpa,
} = require('./lib.cjs');

const r = reporter('rank-recipe-trial');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `rank-trial-${name}.png`), fullPage: true });
const text = (page) => page.evaluate(() => document.body.innerText);
const tid = (id) => `[data-testid="${id}"]`;

async function clickText(page, label) {
    const ok = await page.evaluate((label) => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(label));
        if (b) b.click();
        return !!b;
    }, label);
    if (!ok) throw new Error(`нет кнопки «${label}»`);
    await sleep(200);
}

async function serverState(page) {
    const progress = await apiFetch(page, 'GET', '/api/games/progress?game_id=rank_recipe');
    return JSON.stringify(progress.data);
}

async function run(width, height, tag) {
    const browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    const issues = watch(page);
    const ev = captureGameEvents(page);
    try {
        await login(page, USERS.alice);
        const before = await serverState(page);
        await page.goto(BASE + '/games/rank_recipe', { waitUntil: 'networkidle0' });
        await page.waitForSelector('li > button.card-interactive');
        const atPick = ev.mark;                             // журнал — с момента выбора рецепта
        await page.click('li > button.card-interactive');  // первый рецепт
        await page.waitForFunction(() => document.body.innerText.includes('Понятно, к примеру'), { timeout: 8000 });
        await clickText(page, 'Понятно, к примеру');
        await page.waitForSelector(tid('rank-trial'));
        await settle(page);
        r.ok(`${tag} T0 выбор рецепта и пример не отправили событий (нет преждевременного level_start)`,
            ev.since(atPick).length === 0, ev.since(atPick).join(','));
        const t0 = await text(page);
        r.ok(`${tag} T1 пример открыт до обычного уровня, координаты видны`,
            /\(1, 0\)/.test(t0) && /\(2, 0\)/.test(t0) && /\(0, 1\)/.test(t0) && /1 из 2/.test(t0));
        await shot(page, `${tag}-1-start`);

        await page.click(tid('rank-trial-option-2-0'));
        await sleep(200);
        const wrong = await page.$eval(tid('rank-trial-feedback'), (e) => ({ c: e.dataset.correct, t: e.textContent }));
        r.ok(`${tag} T2 (2, 0): объяснение «усиливает существующий вкус», ранг 1`,
            wrong.c === 'false' && /усиливает существующий вкус/.test(wrong.t) && /ранг остаётся 1/.test(wrong.t));
        r.ok(`${tag} T3 после ошибки — тот же шаг, кнопки «дальше» нет`,
            !(await page.$(tid('rank-trial-continue'))) && /1 из 2/.test(await text(page)));
        await shot(page, `${tag}-2-wrong`);

        await page.click(tid('rank-trial-option-0-1'));
        await sleep(200);
        const right = await page.$eval(tid('rank-trial-feedback'), (e) => ({ c: e.dataset.correct, t: e.textContent }));
        r.ok(`${tag} T4 (0, 1): новое направление, ранг с 1 до 2`,
            right.c === 'true' && /новое направление/.test(right.t) && /повышает ранг с 1 до 2/.test(right.t) && /2 из 2/.test(await text(page)));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        r.ok(`${tag} T5 без горизонтальной прокрутки`, overflow <= 0, `лишние ${overflow} px`);
        const tap = await page.$eval(tid('rank-trial-option-0-1'), (e) => e.getBoundingClientRect().height);
        r.ok(`${tag} T6 варианты удобны для касания (≥ 44 px)`, tap >= 44, `${tap}px`);
        await shot(page, `${tag}-3-right`);

        await page.click(tid('rank-trial-continue'));
        await sleep(300);
        const lvl = await text(page);
        r.ok(`${tag} T7 после примера — обычный уровень с пустым котлом`,
            !(await page.$(tid('rank-trial'))) && /ПОЛНОТА ВКУСА/.test(lvl) && /ОСЕЧКИ/.test(lvl) && /Полка ингредиентов/i.test(lvl));
        await settle(page);
        r.ok(`${tag} T7a на поле — ровно один level_start`, ev.bounds(atPick).join(',') === 'level_start', ev.since(atPick).join(','));
        await shot(page, `${tag}-4-level`);

        // Ход раунда: первый ингредиент с полки — в котёл.
        const picked = await page.evaluate(() => {
            const b = [...document.querySelectorAll('button.p-3.text-left')].find((x) => !x.disabled);
            if (b) b.click();
            return !!b;
        });
        await sleep(300);
        const board = await text(page);

        // «Как играть» → пример снова → пропуск.
        await page.click('button[aria-label="Как играть"]');
        await page.waitForSelector(tid('rank-trial-replay'));
        await page.click(tid('rank-trial-replay'));
        await page.waitForSelector(tid('rank-trial'));
        r.ok(`${tag} T8 «Как играть» запускает пример снова`, /\(1, 0\)/.test(await text(page)));
        await page.click(tid('rank-trial-skip'));
        await sleep(300);
        r.ok(`${tag} T9 «Пропустить пример» возвращает к уровню`, !(await page.$(tid('rank-trial'))) && /Полка ингредиентов/i.test(await text(page)));
        r.ok(`${tag} T9a повтор примера сохранил котёл раунда`, picked && (await text(page)) === board);

        await settle(page);
        r.ok(`${tag} T10 с выбора рецепта — один level_start, без level_abandon; пример событий не шлёт`,
            ev.bounds(atPick).join(',') === 'level_start', ev.since(atPick).join(','));

        // Уход из примера до поля: ни level_start, ни level_abandon.
        await page.goto(BASE + '/games/rank_recipe', { waitUntil: 'networkidle0' });   // новая сессия страницы — пример снова первым
        const atLeave = ev.mark;
        await page.click('li > button.card-interactive');
        await sleep(300);
        if (/Понятно, к примеру/.test(await text(page))) await clickText(page, 'Понятно, к примеру');
        await page.waitForSelector(tid('rank-trial'));
        await leaveViaSpa(page);
        await settle(page);
        r.ok(`${tag} T13 уход из примера до поля — ни level_start, ни level_abandon`,
            ev.since(atLeave).length === 0, ev.since(atLeave).join(','));
        r.ok(`${tag} T11 прогресс игры на сервере не изменился`, (await serverState(page)) === before);
        r.ok(`${tag} T12 без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
            [...issues.errors, ...issues.csp].join(' | '));
    } catch (e) {
        r.ok(`${tag} исключение в прогоне`, false, String(e));
        await shot(page, `${tag}-error`).catch(() => {});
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
