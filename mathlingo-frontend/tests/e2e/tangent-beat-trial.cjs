// «Тангенс на бите»: пробный бит перед «Первым чартом», в браузере на 375 и
// 1280 px. Проверки: подсвечены точка и отрезок; шаг 1 (направление) с ошибкой
// и повтором; шаг 2 (крутизна, «1 деление вправо, 2 вверх») с ошибкой и
// повтором; метроном не запускается; переход к обычному чарту; повтор через
// «Как играть»; пропуск; без горизонтальной прокрутки; без изменения прогресса.
// Телеметрия пишется с момента выбора чарта: выбор и пример не шлют ничего,
// level_start — один раз при первом попадании на поле; повтор примера не
// трогает разметку и второй старт не шлёт; уход из примера до поля — ни
// level_start, ни level_abandon.
//
// Стенд: python tests/e2e/local_stand.py (порт 8765), сборка уже в dist.
//   NODE_PATH=<puppeteer-core> CHROME_PATH=/usr/bin/chromium node tests/e2e/tangent-beat-trial.cjs
const path = require('node:path');
const {
    BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, apiFetch, reporter, captureGameEvents, settle, leaveViaSpa,
} = require('./lib.cjs');

const r = reporter('tangent-beat-trial');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `beat-trial-${name}.png`), fullPage: true });
const text = (page) => page.evaluate(() => document.body.innerText);
const tid = (id) => `[data-testid="${id}"]`;
const feedback = (page) => page.$eval(tid('beat-trial-feedback'), (e) => ({ c: e.dataset.correct, t: e.textContent }));

async function clickText(page, label) {
    const ok = await page.evaluate((label) => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(label));
        if (b) b.click();
        return !!b;
    }, label);
    if (!ok) throw new Error(`нет кнопки «${label}»`);
    await sleep(200);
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
        const before = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=tangent_beat')).data);
        await page.goto(BASE + '/games/tangent_beat', { waitUntil: 'networkidle0' });
        const atPick = ev.mark;                             // журнал — с момента выбора чарта
        await clickText(page, 'Первый чарт');
        await page.waitForFunction(() => document.body.innerText.includes('Понятно, к пробному биту'), { timeout: 8000 });
        await clickText(page, 'Понятно, к пробному биту');
        await page.waitForSelector(tid('beat-trial'));
        await settle(page);
        r.ok(`${tag} B0 выбор чарта и пример не отправили событий (нет преждевременного level_start)`,
            ev.since(atPick).length === 0, ev.since(atPick).join(','));
        r.ok(`${tag} B1 пробный бит до чарта: подсвечены точка и отрезок, без метронома`,
            !!(await page.$(tid('beat-trial-point'))) && !!(await page.$(tid('beat-trial-segment')))
            && !/Запустить метроном/.test(await text(page)));
        await shot(page, `${tag}-1-step1`);

        await page.click(tid('beat-trial-dir-down'));
        await sleep(150);
        let f = await feedback(page);
        r.ok(`${tag} B2 шаг 1, ошибка: объяснение и тот же шаг`, f.c === 'false' && !!(await page.$(tid('beat-trial-dir-up'))), f.t);
        await page.click(tid('beat-trial-dir-up'));
        await sleep(150);
        f = await feedback(page);
        r.ok(`${tag} B3 шаг 1, «вверх» — к шагу 2 со стрелками «1 деление вправо, 2 вверх»`,
            f.c === 'true' && /1 деление вправо/.test(await page.$eval(tid('beat-trial-rise'), (e) => e.textContent))
            && /2 вверх/.test(await page.$eval(tid('beat-trial-rise'), (e) => e.textContent)));
        await shot(page, `${tag}-2-step2`);

        await page.click(tid('beat-trial-lane-up'));
        await sleep(150);
        f = await feedback(page);
        r.ok(`${tag} B4 шаг 2, «вверх» — ошибка с правилом, тот же шаг`,
            f.c === 'false' && /подъём на 2 — «круто вверх»/.test(f.t) && !(await page.$(tid('beat-trial-continue'))));
        await shot(page, `${tag}-3-wrong`);
        await page.click(tid('beat-trial-lane-steepUp'));
        await sleep(150);
        f = await feedback(page);
        r.ok(`${tag} B5 шаг 2, «круто вверх» — верно`, f.c === 'true' && /1 деление вправо — 2 вверх/.test(f.t));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        r.ok(`${tag} B6 без горизонтальной прокрутки`, overflow <= 0, `лишние ${overflow} px`);
        // Подписи «1 деление вправо / 2 вверх» читаемы: в SVG не мельче 10 px на экране и дублированы текстом.
        const label = await page.evaluate(() => {
            const t = [...document.querySelectorAll('[data-testid="beat-trial-rise"] text')];
            return Math.min(...t.map((e) => e.getBoundingClientRect().height));
        });
        r.ok(`${tag} B6a подписи стрелок читаемы (≥ 10 px) и продублированы текстом`,
            label >= 10 && !!(await page.$('[data-testid="beat-trial-rise-legend"]')), `высота подписи ${label.toFixed(1)} px`);
        await shot(page, `${tag}-4-done`);

        await page.click(tid('beat-trial-continue'));
        await sleep(300);
        const chart = await text(page);
        r.ok(`${tag} B7 после примера — обычный «Первый чарт», ничего не размечено`,
            !(await page.$(tid('beat-trial'))) && /Первый чарт/.test(chart) && /Запустить метроном/.test(chart)
            && (await page.$$('button[aria-label$="не отмечен"]')).length === 5);
        await settle(page);
        r.ok(`${tag} B7a на поле — ровно один level_start`, ev.bounds(atPick).join(',') === 'level_start', ev.since(atPick).join(','));
        await shot(page, `${tag}-5-chart`);

        await page.click('button[aria-label="плоско"]');      // ход раунда: отметить бит
        await sleep(200);
        const marked = await page.$$eval('button[aria-label^="Бит "]', (els) => els.map((e) => e.getAttribute('aria-label')).join(' | '));

        await page.click('button[aria-label="Как играть"]');
        await page.waitForSelector(tid('beat-trial-replay'));
        await page.click(tid('beat-trial-replay'));
        await page.waitForSelector(tid('beat-trial'));
        r.ok(`${tag} B8 «Как играть» запускает пробный бит снова`, true);
        await page.click(tid('beat-trial-skip'));
        await sleep(300);
        r.ok(`${tag} B9 «Пропустить пример» — к чарту`, !(await page.$(tid('beat-trial'))) && /Запустить метроном/.test(await text(page)));
        const markedAfter = await page.$$eval('button[aria-label^="Бит "]', (els) => els.map((e) => e.getAttribute('aria-label')).join(' | '));
        r.ok(`${tag} B9a повтор примера сохранил разметку раунда`, /отмечено/.test(marked) && markedAfter === marked, `${marked} → ${markedAfter}`);

        await settle(page);
        r.ok(`${tag} B10 с выбора чарта — один level_start, без level_abandon; пример событий не шлёт`,
            ev.bounds(atPick).join(',') === 'level_start', ev.since(atPick).join(','));

        // Уход из примера до поля: ни level_start, ни level_abandon.
        await page.goto(BASE + '/games/tangent_beat', { waitUntil: 'networkidle0' });  // новая сессия страницы — пример снова первым
        const atLeave = ev.mark;
        await clickText(page, 'Первый чарт');
        await sleep(300);
        if (/Понятно, к пробному биту/.test(await text(page))) await clickText(page, 'Понятно, к пробному биту');
        await page.waitForSelector(tid('beat-trial'));
        await leaveViaSpa(page);
        await settle(page);
        r.ok(`${tag} B13 уход из примера до поля — ни level_start, ни level_abandon`,
            ev.since(atLeave).length === 0, ev.since(atLeave).join(','));
        const after = JSON.stringify((await apiFetch(page, 'GET', '/api/games/progress?game_id=tangent_beat')).data);
        r.ok(`${tag} B11 прогресс на сервере не изменился`, after === before);
        r.ok(`${tag} B12 без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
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
