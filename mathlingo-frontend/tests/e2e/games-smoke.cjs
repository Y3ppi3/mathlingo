#!/usr/bin/env node
// tests/e2e/games-smoke.cjs — аудит каталога игр глазами НОВОГО ученика.
//
// Новый аккаунт (без уровня, без группы, без назначений) открывает каждую
// игру каталога так же, как из «Игр» (/games): internal — /games/{id},
// тематические — /subject/{sid}/game/{id}. Для каждой фиксируются: что
// показано (заголовок, ошибка «недоступна»), ошибки страницы, скриншоты на
// 1440 и 390. Плюс карта предмета и каталог. Это ДЫМОВОЙ прогон: стартует ли
// игра без настройки администратором; полноценные игровые сессии — отдельно.
//
//   OUT_DIR=… node tests/e2e/games-smoke.cjs      (стенд — local_stand.py)
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, reporter } = require('./lib.cjs');

const SHOTS = path.join(OUT, 'games-smoke');
fs.mkdirSync(SHOTS, { recursive: true });

(async () => {
    const r = reporter('games-smoke');
    const browser = await launch();
    const page = await browser.newPage();
    const issues = watch(page);
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    await page.setViewport({ width: 1440, height: 900 });

    // Новый ученик: регистрация ставит сессионную куку.
    const tag = Date.now().toString(36);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const reg = await page.evaluate(async (tag) => {
        const res = await fetch('/api/register/', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'newbie' + tag, email: `newbie${tag}@example.com`, password: 'Newbie-pass-123' }),
        });
        return res.status;
    }, tag);
    r.ok('GS0 регистрация нового ученика', reg === 200, `status=${reg}`);

    const { catalog, subjects } = await page.evaluate(async () => {
        const c = await fetch('/api/games/catalog', { credentials: 'include' }).then((x) => x.json());
        const s = await fetch('/api/subjects', { credentials: 'include' }).then((x) => x.json()).catch(() => []);
        return { catalog: c.entries, subjects: s };
    });
    r.note('GS1 каталог', `${catalog.length} игр; предметов: ${subjects.length}`);

    await page.goto(BASE + '/games', { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    await page.screenshot({ path: path.join(SHOTS, 'hub-1440.png') });

    const rows = [];
    for (const g of catalog) {
        // Канонический адрес — /games/{id} у всех игр (сценарным предмет не нужен).
        const url = `/games/${g.id}`;
        const before = issues.errors.length;
        for (const [w, h] of [[1440, 900], [390, 844]]) {
            await page.setViewport({ width: w, height: h });
            await page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
            await sleep(2200);
            await page.screenshot({ path: path.join(SHOTS, `${g.id}-${w}.png`) });
        }
        const info = await page.evaluate(() => {
            const text = document.body.innerText;
            return {
                path: location.pathname,
                unavailable: /недоступн|не найден|не удалось загрузить/i.test(text),
                snippet: text.replace(/\s+/g, ' ').slice(0, 160),
                buttons: document.querySelectorAll('main button, [role="main"] button, button').length,
            };
        });
        const errors = issues.errors.slice(before);
        rows.push({ id: g.id, kind: g.launch.kind, url, ...info, errors });
        r.ok(`GS-${g.id} стартует без настройки`, !info.unavailable && errors.length === 0,
            `${info.unavailable ? 'недоступна' : ''} ${errors.join(' | ')} — ${info.snippet}`);
    }

    await page.setViewport({ width: 1440, height: 900 });
    // Старые ссылки /subject/{sid}/game/{id} (задания репетиторов, карты приключений) не ломаются.
    for (const g of catalog.filter((e) => e.launch.kind === 'subject')) {
        await page.goto(`${BASE}/subject/${subjects[0]?.id ?? 1}/game/${g.id}`, { waitUntil: 'domcontentloaded' });
        await sleep(1800);
        const bad = await page.evaluate(() => /недоступн|не найден|не удалось загрузить/i.test(document.body.innerText));
        r.ok(`GS-legacy-${g.id} старый адрес через предмет`, !bad);
    }
    for (const s of subjects) {
        await page.goto(`${BASE}/subject/${s.id}/map`, { waitUntil: 'domcontentloaded' });
        await sleep(2000);
        await page.screenshot({ path: path.join(SHOTS, `map-subject-${s.id}.png`) });
        const t = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300));
        r.note(`GS-map-${s.id}`, t);
    }

    fs.writeFileSync(path.join(OUT, 'games-smoke-rows.json'), JSON.stringify(rows, null, 2));
    await browser.close();
    r.finish();
})();
