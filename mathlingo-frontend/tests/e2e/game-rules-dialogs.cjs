// «Как играть» во всех 25 играх: 375 и 1280 px, светлая и тёмная тема, плюс
// невысокие экраны 375×600 и 1280×700.
// Для каждой игры (и для режима «Судьба» у «Стрелки Судьбы»):
//   R1 правила не обрезаны — каждый абзац и пункт окна можно докрутить, и в
//      его точке лежит он сам (не край экрана, не навбар, не подвал);
//   R2 кнопка продолжения достижима настоящим касанием;
//   R3 закрытие с клавиатуры (Enter на кнопке продолжения);
//   R4 после закрытия ничего не перекрывает поле: нет затемнения, первые
//      кнопки игры видны и нажимаемы;
//   R5 «Как играть» открывается снова с клавиатуры (Tab до кнопки, Enter),
//      фокус попадает в правила;
//   R6 и снова закрывается с клавиатуры (Escape), фокус возвращается к «?».
//   R2v в модальном окне кнопка продолжения видна сразу, без прокрутки, а
//       длинный текст прокручивается внутри окна, не страница;
//   R7 правила, открытые посреди раунда, не меняют поле: за 2,5 с чтения
//      текст игры (время, счёт, собранное) тот же;
//   R8 пока окно открыто, приложение под ним inert: клик по аватару не
//      открывает меню профиля, Tab не выходит из окна;
//   R9 меню профиля → Escape закрывает его; затем правила с клавиатуры →
//      Escape закрывает их, фокус на «?», меню не открылось;
//   R10 «Гаусс-Жордан» на 375 px: после закрытия правил матрица и «Умножить»
//       видны без прокрутки.
// Игры на общей странице (GamePage) показывают правила на стартовом экране и
// по «?» посреди раунда — раунд в это время на паузе.
//
// Стенд: python tests/e2e/local_stand.py (порт 8765), сборка уже в dist.
//   NODE_PATH=<puppeteer-core> CHROME_PATH=/usr/bin/chromium node tests/e2e/game-rules-dialogs.cjs
//   ONLY=gauss_jordan,deriv-fall — ограничить список игр; VIEWPORTS=375x600,1280x700xdark — экраны.
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, reporter } = require('./lib.cjs');

const r = reporter('game-rules-dialogs');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `rules-${name}.png`) });

/** id игры → как дойти до правил: null — правила сразу; строка — название уровня; иначе первый уровень списка. */
const GAMES = [
    ['balance-scales'], ['number-line'], ['speed-math'],
    ['gauss_jordan'], ['eigen_arrow'], ['eigen_arrow', 'Через одну', 'eigen_fate'], ['breach_echelon'], ['rank_recipe'],
    ['basis_empire', 'Первая смена'], ['velocity_run'], ['growth_garden'], ['tangent_beat'], ['brake_line'],
    ['deriv-fall', null], ['rain_bracket'], ['integrator_shield'], ['exposure_frame'], ['wind_throw'],
    ['integral-builder', null], ['convergence_solitaire'], ['infinite_descent'], ['infinite_deck'], ['limit_reach'],
    ['limits-approach', null], ['series-filling', null], ['slope-field', null],
];
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;

/** Кнопка продолжения в правилах: «Понятно…» или «Начать…» на стартовом экране. */
const CONTINUE_RE = '^(Понятно|Начать)';

async function findContinue(page) {
    return page.evaluate((re) => {
        const b = [...document.querySelectorAll('button')].find((x) => new RegExp(re).test(x.textContent.trim()) && !x.disabled);
        if (!b) return null;
        b.setAttribute('data-rules-continue', '1');
        return b.textContent.trim();
    }, CONTINUE_RE);
}

/**
 * Контейнер правил: модальное окно (fixed) или ближайшая карточка/экран
 * вокруг кнопки продолжения. Проверяем каждый текстовый блок и саму кнопку:
 * после прокрутки к нему в его точке лежит он сам.
 */
async function audit(page) {
    return page.evaluate(() => {
        const cont = document.querySelector('[data-rules-continue]');
        const modal = cont.closest('[data-rules-overlay]') || cont.closest('div.fixed');
        const scroller = modal ? modal.querySelector('[data-rules-body]') : null;
        // Видна ли кнопка продолжения сразу, ДО любой прокрутки.
        const atOnce = (() => {
            const rc = cont.getBoundingClientRect();
            if (rc.top < 0 || rc.bottom > innerHeight) return false;
            const hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
            return !!hit && cont.contains(hit);
        })();
        const pageY0 = window.scrollY;
        let box = modal || cont.parentElement;
        // Поднимаемся до блока, где есть заголовок или абзацы правил.
        while (!modal && box && box.querySelectorAll('p, li').length < 2) box = box.parentElement;
        const blocks = [...box.querySelectorAll('h2, h3, p, li')].filter((e) => e.offsetParent && e.textContent.trim());
        const blocked = [];
        const probe = (el) => {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const rc = el.getBoundingClientRect();
            const pts = [[rc.left + Math.min(12, rc.width / 2), rc.top + Math.min(8, rc.height / 2)],
                [rc.left + Math.min(12, rc.width / 2), rc.bottom - Math.min(6, rc.height / 2)]];
            return pts.every(([x, y]) => {
                if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
                const hit = document.elementFromPoint(x, y);
                return !!hit && (el.contains(hit) || hit.contains(el));
            });
        };
        for (const b of blocks) if (!probe(b)) blocked.push(b.textContent.trim().slice(0, 50));
        const contOk = (() => {
            cont.scrollIntoView({ block: 'nearest' });
            const rc = cont.getBoundingClientRect();
            const hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
            return !!hit && cont.contains(hit);
        })();
        const card = (modal ? (modal.querySelector('[data-rules-root]') || modal.firstElementChild) : box).getBoundingClientRect();
        const innerScroll = scroller ? scroller.scrollHeight > scroller.clientHeight + 1 : null;
        const pageMoved = window.scrollY !== pageY0;
        if (scroller) scroller.scrollTop = 0;
        if (modal) modal.scrollTop = 0; else window.scrollTo(0, 0);
        return {
            kind: modal ? 'окно' : 'экран', rulesModal: !!cont.closest('[data-rules-overlay]'), blocks: blocks.length, blocked, contOk, atOnce, innerScroll, pageMoved,
            card: `${Math.round(card.top)}…${Math.round(card.bottom)} / ${innerHeight}`,
            dark: document.documentElement.classList.contains('dark'),
            bg: getComputedStyle(modal ? (modal.querySelector('[data-rules-root]') || modal.firstElementChild) : document.body).backgroundColor,
        };
    });
}

/** После закрытия: нет затемнения поверх игры, первые кнопки поля нажимаемы. */
async function boardFree(page) {
    return page.evaluate(() => {
        // offsetParent у fixed-элементов всегда null — видимость по getClientRects.
        const overlay = [...document.querySelectorAll('div.fixed.inset-0')].find((d) => /bg-black/.test(d.className) && d.getClientRects().length > 0);
        const main = document.querySelector('main') || document.body;
        const buttons = [...main.querySelectorAll('button')]
            .filter((b) => !b.disabled && b.offsetParent && !b.closest('nav, footer'))
            .slice(0, 4);
        const covered = [];
        for (const b of buttons) {
            b.scrollIntoView({ block: 'nearest' });
            const rc = b.getBoundingClientRect();
            const hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
            if (!hit || !b.contains(hit)) covered.push(`${(b.getAttribute('aria-label') || b.textContent).trim().slice(0, 30)} ← ${hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : 'вне экрана'}`);
        }
        window.scrollTo(0, 0);
        return { overlay: !!overlay, checked: buttons.length, covered };
    });
}

const active = (page) => page.evaluate(() => {
    const a = document.activeElement;
    return a ? { tag: a.tagName, label: a.getAttribute('aria-label'), text: a.textContent.trim().slice(0, 30), inRules: !!a.closest('[data-rules-root]') || !!a.closest('[role="dialog"]') } : null;
});

/** Tab вперёд, пока фокус не встанет на «Как играть» (не больше 60 шагов). */
async function tabTo(page, label) {
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
    for (let i = 0; i < 60; i += 1) {
        await page.keyboard.press('Tab');
        const a = await active(page);
        if (a && a.label === label) return i + 1;
    }
    return -1;
}

async function openRules(page, gameId, level) {
    await page.goto(`${BASE}/games/${gameId}`, { waitUntil: 'networkidle0' });
    await sleep(400);
    if (await findContinue(page)) return true;
    if (level === null) return false;
    const picked = await page.evaluate((title) => {
        const scope = document.querySelector('main') || document.body;
        const b = title
            ? [...scope.querySelectorAll('button')].find((x) => x.textContent.includes(title))
            : scope.querySelector('li button');
        if (b) b.click();
        return !!b;
    }, level || null);
    if (!picked) return false;
    await sleep(600);
    return !!(await findContinue(page));
}

async function run(width, height, theme) {
    const tag = height === 740 || height === 900 ? `${width}-${theme}` : `${width}x${height}-${theme}`;
    const browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    const issues = watch(page);
    try {
        await login(page, USERS.alice);
        for (const [gameId, level, alias] of GAMES) {
            const name = alias || gameId;
            if (ONLY && !ONLY.has(name)) continue;
            const t = `${tag} ${name}`;
            try {
                // Свежая страница: флаги «правила уже видели» живут в модулях игр.
                if (!(await openRules(page, gameId, level))) { r.ok(`${t} R0 правила открылись`, false); continue; }
                await shot(page, `${tag}-${name}`);           // так правила видит ученик при входе
                const a = await audit(page);
                r.ok(`${t} R1 правила не обрезаны (${a.kind}, блоков ${a.blocks})`, a.blocked.length === 0, `${a.card} | ${a.blocked.join(' ¦ ')}`);
                r.ok(`${t} R2 кнопка продолжения достижима`, a.contOk, a.card);
                if (theme === 'dark') r.ok(`${t} R2d тёмная тема у правил`, a.dark && !/255, 255, 255/.test(a.bg), a.bg);
                if (a.rulesModal) {
                    r.ok(`${t} R2v кнопка продолжения видна сразу; текст прокручивается в окне, а не страница`,
                        a.atOnce && !a.pageMoved, `${a.card} | внутренняя прокрутка: ${a.innerScroll}`);
                }

                // R3: закрыть с клавиатуры — фокус на кнопке и Enter.
                await page.focus('[data-rules-continue]');
                await page.keyboard.press('Enter');
                await sleep(500);
                const gone = !(await page.$('[data-rules-continue]'));
                r.ok(`${t} R3 закрываются с клавиатуры (Enter)`, gone);
                // После правил у части игр — пробный пример: пропускаем, дальше смотрим поле.
                const trialSkip = await page.$('[data-testid$="-trial-skip"], [data-testid="explorer-done"]');
                if (trialSkip) { await trialSkip.click(); await sleep(400); }
                if (name === 'gauss_jordan' && width < 500 && height >= 740) {   // требование — 375×740
                    const g = await page.evaluate(() => {
                        const inView = (el) => { if (!el) return false; const rc = el.getBoundingClientRect(); return rc.top >= 64 && rc.bottom <= innerHeight; };
                        const mult = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Умножить');
                        return {
                            y: window.scrollY, matrix: inView(document.querySelector('[data-testid="gj-row-0"]')) && inView(document.querySelector('[data-testid="gj-row-1"]')),
                            mult: inView(mult), firstMove: [...document.querySelectorAll('span')].some((e) => e.textContent.trim() === 'Первый ход'),
                        };
                    });
                    r.ok(`${t} R10 после правил сразу видны матрица и «Умножить», дубля «Первый ход» нет`,
                        g.y === 0 && g.matrix && g.mult && !g.firstMove, JSON.stringify(g));
                    await shot(page, `${tag}-${name}-after`);
                }
                const free = await boardFree(page);
                r.ok(`${t} R4 после закрытия поле свободно`, !free.overlay && free.covered.length === 0 && free.checked > 0,
                    JSON.stringify(free));

                // R5/R6 — повторное открытие и закрытие с клавиатуры.
                // Игры GamePage: «?» появляется, когда раунд пошёл (у «Падения» — после отсчёта 3-2-1).
                let hasHelp = await page.$('button[aria-label="Как играть"]');
                for (let i = 0; i < 10 && !hasHelp; i += 1) { await sleep(500); hasHelp = await page.$('button[aria-label="Как играть"]'); }
                if (!hasHelp) { r.note(`${t} R5`, 'кнопки «Как играть» в игре нет (правила — на стартовом экране)'); continue; }
                const tabs = await tabTo(page, 'Как играть');
                r.ok(`${t} R5a «Как играть» достижима по Tab`, tabs > 0, `шагов: ${tabs}`);
                if (tabs < 0) continue;
                await page.keyboard.press('Enter');
                await sleep(400);
                const reopened = !!(await findContinue(page));
                const f1 = await active(page);
                r.ok(`${t} R5b Enter открывает правила, фокус в правилах`, reopened && !!f1 && f1.inRules, JSON.stringify(f1));
                const snap = () => page.evaluate(() => (document.querySelector('main') || document.getElementById('root')).innerText);
                const s1 = await snap();
                await sleep(2500);
                const s2 = await snap();
                r.ok(`${t} R7 пока правила открыты, раунд стоит (время и поле те же)`, s1 === s2,
                    `${(s1.match(/\d+:\d\d/) || [''])[0]} → ${(s2.match(/\d+:\d\d/) || [''])[0]}`);
                // R8 — только для модальных окон (у полноэкранных правил шапка доступна).
                if (await page.$('[data-rules-overlay]')) {
                    const inert = await page.evaluate(() => {
                        const avatar = document.querySelector('[data-testid="profile-menu-button"]');
                        const rc = avatar ? avatar.getBoundingClientRect() : null;
                        return { rootInert: document.getElementById('root').hasAttribute('inert'), x: rc && rc.left + rc.width / 2, y: rc && rc.top + rc.height / 2 };
                    });
                    if (inert.x !== null) await page.mouse.click(inert.x, inert.y);
                    await sleep(300);
                    const menuAfter = await page.evaluate(() => document.querySelector('[data-testid="profile-menu-button"]')?.getAttribute('aria-expanded'));
                    let tabEscaped = null;
                    for (let i = 0; i < 12; i += 1) {
                        await page.keyboard.press('Tab');
                        const a = await active(page);
                        if (!a || !a.inRules) { tabEscaped = a; break; }
                    }
                    r.ok(`${t} R8 под окном всё недоступно: #root inert, аватар не открывает меню, Tab остаётся в окне`,
                        inert.rootInert && menuAfter !== 'true' && tabEscaped === null, JSON.stringify({ inert, menuAfter, tabEscaped }));
                }
                const again = await audit(page);
                r.ok(`${t} R5c повторно открытые правила не обрезаны`, again.blocked.length === 0 && again.contOk, `${again.card} | ${again.blocked.join(' ¦ ')}`);
                await page.keyboard.press('Escape');
                await sleep(400);
                const closed = !(await page.$('[data-rules-continue]')) || !(await findContinue(page));
                const f2 = await active(page);
                r.ok(`${t} R6 Escape закрывает, фокус возвращается к «Как играть»`, closed && !!f2 && f2.label === 'Как играть', JSON.stringify(f2));
                const free2 = await boardFree(page);
                r.ok(`${t} R6b после повторного закрытия поле свободно`, !free2.overlay && free2.covered.length === 0, JSON.stringify(free2));
                // R7c — контроль чувствительности R7: где на поле есть часы, после
                // закрытия правил они снова идут (иначе R7 прошёл бы и у сломанной паузы).
                const clockRe = /\b\d+:\d\d\b/;
                const c1 = await snap();
                if (clockRe.test(c1) && clockRe.test(s1)) {
                    await sleep(2500);
                    const c2 = await snap();
                    r.ok(`${t} R7c после закрытия правил часы снова идут`, c1.match(clockRe)[0] !== c2.match(clockRe)[0],
                        `${c1.match(clockRe)[0]} → ${c2.match(clockRe)[0]}`);
                }

                // R9: меню профиля, потом правила — Escape у каждого закрывает своё.
                await page.click('[data-testid="profile-menu-button"]');
                await sleep(300);
                const menuOpen = await page.$eval('[data-testid="profile-menu-button"]', (b) => b.getAttribute('aria-expanded'));
                await page.keyboard.press('Escape');
                await sleep(300);
                const menuClosed = await page.$eval('[data-testid="profile-menu-button"]', (b) => b.getAttribute('aria-expanded'));
                await tabTo(page, 'Как играть');
                await page.keyboard.press('Enter');
                await sleep(400);
                const rulesUp = !!(await page.$('[data-rules-root]')) || !!(await findContinue(page));
                await page.keyboard.press('Escape');
                await sleep(400);
                const f3 = await active(page);
                const menuEnd = await page.$eval('[data-testid="profile-menu-button"]', (b) => b.getAttribute('aria-expanded'));
                r.ok(`${t} R9 меню профиля закрывается Escape; затем правила: Escape → фокус на «?», меню закрыто`,
                    menuOpen === 'true' && menuClosed === 'false' && rulesUp && !!f3 && f3.label === 'Как играть' && menuEnd === 'false',
                    JSON.stringify({ menuOpen, menuClosed, rulesUp, f3, menuEnd }));
                // R9b: меню открыто — с клавиатуры на «?» и Enter (щёлкнуть мышью
                // на 375 px нельзя: меню лежит поверх «?»). Меню закрывается, как
                // только фокус уходит из него; Escape закрывает правила, фокус на «?».
                await page.click('[data-testid="profile-menu-button"]');
                await sleep(300);
                await page.focus('button[aria-label="Как играть"]');
                await page.keyboard.press('Enter');
                await sleep(400);
                const b = await page.evaluate(() => ({
                    menu: document.querySelector('[data-testid="profile-menu-button"]').getAttribute('aria-expanded'),
                    rules: !!document.querySelector('[data-rules-root]'),
                    inert: document.getElementById('root').hasAttribute('inert'),
                    modal: !!document.querySelector('[data-rules-overlay]'),
                }));
                await page.keyboard.press('Escape');
                await sleep(400);
                const f4 = await active(page);
                const gone4 = !(await page.$('[data-rules-root]'));
                r.ok(`${t} R9b меню открыто → «?»: меню закрылось, правила открыты; Escape → фокус на «?»`,
                    b.menu === 'false' && b.rules && (b.inert || !b.modal) && gone4 && !!f4 && f4.label === 'Как играть', JSON.stringify({ b, gone4, f4 }));
            } catch (e) {
                r.ok(`${t} исключение`, false, String(e).slice(0, 300));
                await shot(page, `${tag}-${name}-error`).catch(() => {});
            }
        }
        r.ok(`${tag} без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
            [...issues.errors, ...issues.csp].join(' | ').slice(0, 400));
    } finally {
        await browser.close();
    }
}

// Основная матрица — 375×740 и 1280×900 в обеих темах; невысокие экраны
// (375×600 — телефон с панелями браузера, 1280×700 — ноутбук) — в светлой:
// на них проверяется именно прокрутка длинных правил.
const MATRIX = process.env.VIEWPORTS
    ? process.env.VIEWPORTS.split(',').map((v) => { const [w, h, theme = 'light'] = v.split('x'); return [+w, +h, theme]; })
    : [[375, 740, 'light'], [375, 740, 'dark'], [1280, 900, 'light'], [1280, 900, 'dark'], [375, 600, 'light'], [1280, 700, 'light']];

(async () => {
    for (const [w, h, theme] of MATRIX) await run(w, h, theme);
    r.finish();
    console.log(`скриншоты: ${OUT}`);
})();
