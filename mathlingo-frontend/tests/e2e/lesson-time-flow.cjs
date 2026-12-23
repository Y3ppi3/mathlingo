// Время занятий и отчёт (ВКР-10, docs/MEASUREMENT.md).
//
//   E2E_PILOT=1 python tests/e2e/local_stand.py     # свежий стенд с учебным набором
//   node tests/e2e/lesson-time-flow.cjs
//
// Ученик A проходит тему целиком: визиты записываются, скрытая вкладка времени
// не добавляет. У ученика B приём времени отвечает ошибкой — занятие идёт как
// обычно, а в отчёт ученик не входит. Отчёт смотрит администратор.
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const PACK = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../../../mathlingo-backend/content_packs/pilot_derivatives.json'), 'utf8'));
const ITEMS = new Map(PACK.skills.flatMap((s) => s.tasks).map((t) => [t.title, t]));
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const URL_PART = '/api/learning/lesson-time';
const tag = Date.now().toString(36);
const report = reporter('lesson-time-flow');

const adminFetch = (page, method, url, body) => page.evaluate(async (method, url, body) => {
    const me = await fetch('/admin/me', { credentials: 'include' });
    const res = await fetch(url, {
        method, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* пусто */ }
    return { status: res.status, data };
}, method, url, body);

async function newPage(browser, width) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    await page.setViewport({ width, height: 900 });
    page.issues = watch(page);
    return page;
}

async function newStudent(browser, name, width) {
    const page = await newPage(browser, width);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const username = `${name}_${tag}`;
    await apiFetch(page, 'POST', '/api/register/', { username, email: `${username}@example.com`, password: 'Learner-pass-123' });
    const me = await apiFetch(page, 'GET', '/api/me');
    if (!me.data?.id) throw new Error(`ученик ${name} не зарегистрирован`);
    // Всё, что страница отправила о времени, и чем ответил сервер.
    page.sent = [];
    page.on('request', (r) => { if (r.url().includes(URL_PART)) page.sent.push(JSON.parse(r.postData())); });
    page.answered = [];
    page.on('response', (r) => { if (r.url().includes(URL_PART)) page.answered.push(r.status()); });
    return { page, id: me.data.id };
}

async function clickText(page, text) {
    const handle = await page.waitForFunction((text) => [...document.querySelectorAll('button, a')]
        .find((el) => el.textContent.trim() === text && !el.disabled), { timeout: 10000 }, text);
    await handle.asElement().click();
}

async function diagnostic(page, base) {
    await page.goto(`${BASE}${base}/diagnostic`, { waitUntil: 'domcontentloaded' });
    for (let n = 0; n < 3; n += 1) {
        await page.waitForSelector('h3');
        if (n === 0) await sleep(1500);
        const item = ITEMS.get(await page.$eval('h3', (el) => el.textContent));
        if (item.options) await (await page.$$('.space-y-3 > div'))[Number(item.correct_answer)].click();
        else await page.type('input[type="text"]', item.correct_answer);
        await clickText(page, n === 2 ? 'Завершить' : 'Далее');
        if (n < 2) await page.waitForFunction((title) => document.querySelector('h3')?.textContent !== title, {}, item.title);
    }
    await page.waitForFunction(() => document.body.textContent.includes('Диагностика завершена'));
}

/** Решает набор с открытой страницы до итогов. */
async function solve(page, mode, total) {
    let previous = 'null';
    for (let n = 0; n < total; n += 1) {
        await page.waitForFunction((mode, previous) => {
            const main = document.querySelector(`[data-testid="pilot-${mode}"]`);
            return main && main.getAttribute('data-task-id') !== previous;
        }, { timeout: 10000 }, mode, previous);
        previous = await page.$eval(`[data-testid="pilot-${mode}"]`, (el) => el.getAttribute('data-task-id'));
        const item = ITEMS.get(await page.$eval(`[data-testid="pilot-${mode}"] form h1`, (el) => el.textContent));
        const skip = await page.$('[data-testid="pilot-explorer"]:not([hidden])');
        if (skip && n === 0) await clickText(page, 'Пропустить исследование').catch(() => {});
        if (item.options) await page.click(`input[name="answer"][value="${item.correct_answer}"]`);
        else await page.type('input[aria-label="Ваш ответ"]', item.correct_answer);
        await clickText(page, 'Ответить');
        if (mode === 'practice') {
            await page.waitForSelector('[data-testid="pilot-verdict"]');
            await clickText(page, n === total - 1 ? 'Завершить' : 'Дальше');
        }
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
}

const setVisibility = (page, state) => page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
}, state);

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    let admin;
    try {
        const a = await newStudent(browser, 'time_a', 375);
        const b = await newStudent(browser, 'time_b', 1440);
        admin = await newPage(browser, 1440);
        await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
        await admin.waitForSelector('input[type="password"]');
        await (await admin.$('input')).type(ADMIN.email);
        await admin.type('input[type="password"]', ADMIN.password);
        await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
        await sleep(800);
        const on = await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning',
            { enabled: false, rules: { users: [a.id, b.id] } });
        report.ok('флаг включён для двух учеников', on.status === 200, JSON.stringify(on));

        const skills = (await apiFetch(a.page, 'GET', '/api/learning/pilot')).data.skills;
        const skill = skills.find((s) => s.code === 'power_rule');
        const base = `/subject/${skill.subject_id}/skill/${skill.skill_id}`;

        await diagnostic(a.page, base);
        await settle(a.page);
        const first = a.page.sent.filter((s) => s.step === 'diagnostic');
        report.ok('диагностика: время отправлено и принято',
            first.length > 0 && first.at(-1).active_ms >= 1000 && a.page.answered.every((s) => s === 200),
            JSON.stringify([first, a.page.answered]));

        a.page.sent.length = 0;
        await a.page.goto(`${BASE}${base}/practice`, { waitUntil: 'domcontentloaded' });
        await a.page.waitForSelector('[data-testid="pilot-practice"]');
        const startedAt = Date.now();
        await sleep(3000);
        await setVisibility(a.page, 'hidden');
        await sleep(500);
        report.ok('скрытие вкладки: накопленное отправлено', a.page.sent.length === 1 && a.page.sent[0].active_ms >= 2000,
            JSON.stringify(a.page.sent));
        await sleep(5000);
        await setVisibility(a.page, 'visible');
        await solve(a.page, 'practice', 4);
        const wall = Date.now() - startedAt;
        await sleep(500);
        const last = a.page.sent.at(-1);
        report.ok('практика: скрытая вкладка времени не добавила',
            last.step === 'practice' && last.skill_id === skill.skill_id && last.active_ms <= wall - 4500,
            JSON.stringify({ last, wall }));
        report.ok('практика: один визит', new Set(a.page.sent.map((s) => s.visit_id)).size === 1, JSON.stringify(a.page.sent));

        const before = a.page.sent.length;
        await sleep(1500);
        report.ok('на итогах время не идёт', a.page.sent.length === before);
        await clickText(a.page, 'К повторной проверке');
        await solve(a.page, 'recheck', 3);
        await sleep(500);
        report.ok('проверка: время отправлено и принято',
            a.page.sent.at(-1).step === 'recheck' && a.page.answered.every((s) => s === 200), JSON.stringify(a.page.answered));

        // Приём времени сломан: ответы принимаются, занятие доходит до конца.
        await b.page.setRequestInterception(true);
        b.page.on('request', (r) => {
            if (r.url().includes(URL_PART)) r.respond({ status: 500, contentType: 'application/json', body: '{}' });
            else r.continue();
        });
        await diagnostic(b.page, base);
        await b.page.goto(`${BASE}${base}/practice`, { waitUntil: 'domcontentloaded' });
        await solve(b.page, 'practice', 4);
        report.ok('ошибка приёма не мешает занятию',
            b.page.sent.length > 0 && b.page.answered.every((s) => s === 500) && !(await b.page.$('[role="alert"]')),
            JSON.stringify([b.page.sent.length, b.page.answered]));

        for (const [name, student] of [['A', a], ['B', b]]) {
            report.ok(`ученик ${name}: без ошибок страницы и CSP`,
                !student.page.issues.errors.length && !student.page.issues.csp.length, JSON.stringify(student.page.issues));
        }

        await admin.goto(BASE + '/admin/quality', { waitUntil: 'domcontentloaded' });
        await admin.waitForSelector('[data-testid="study-metrics"] table');
        await settle(admin);
        const text = await admin.$eval('[data-testid="study-metrics"]', (el) => el.textContent);
        report.ok('отчёт: тема с одним дошедшим и без процента',
            text.includes(skill.name) && text.includes('дошли 1 из 1') && text.includes('мало данных') && !/\d%/.test(text.replace('на 15% быстрее', '')),
            text);
        report.ok('отчёт: ученик без измерений не вошёл', text.includes('время измерено не полностью — 1'), text);
        report.ok('отчёт: без имён учеников', !text.includes(tag), text);
        await admin.screenshot({ path: path.join(OUT, 'lesson-time-report.png'), fullPage: true });
        report.ok('админка: без ошибок страницы', !admin.issues.errors.length, JSON.stringify(admin.issues));
    } finally {
        if (admin) await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning', { enabled: false, rules: {} }).catch(() => {});
        report.finish();
        await browser.close();
    }
})().catch((error) => { console.error(error); process.exit(1); });
