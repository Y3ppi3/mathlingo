// Пилоты «Пределы» и «Ряды»: дашборд → диагностика → исследование и практика →
// повторная проверка без подсказок → дашборд; затем те же исследования в играх и
// самостоятельная задача после раундов.
//
//   E2E_PILOT=1 python tests/e2e/local_stand.py     # стенд с учебными наборами
//   node tests/e2e/pilot-mechanics.cjs
//
// Четыре ученика: 375×740 и 1280×900, обе темы. На телефоне — касания, на
// широком экране — клавиатура. «Ошибающийся» неверно отвечает на первое задание
// каждого набора. Флаг adaptive_learning включается только для этих аккаунтов и
// в конце выключается.
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const PACKS = ['pilot_limits', 'pilot_series'].map((name) => JSON.parse(fs.readFileSync(
    path.resolve(__dirname, `../../../mathlingo-backend/content_packs/${name}.json`), 'utf8')));
const SKILLS = PACKS.map((pack) => pack.skills[0]);
const ITEMS = new Map(SKILLS.flatMap((s) => s.tasks).map((t) => [t.title, t]));
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const STUDENTS = [
    { name: 'phone_light', width: 375, height: 740, theme: 'light', wrongFirst: true },
    { name: 'phone_dark', width: 375, height: 740, theme: 'dark', wrongFirst: false },
    { name: 'wide_light', width: 1280, height: 900, theme: 'light', wrongFirst: false },
    { name: 'wide_dark', width: 1280, height: 900, theme: 'dark', wrongFirst: true },
];
const tag = Date.now().toString(36);
const report = reporter('pilot-mechanics');

const adminFetch = (page, method, url, body) => page.evaluate(async (method, url, body) => {
    const me = await fetch('/admin/me', { credentials: 'include' });
    const res = await fetch(url, {
        method, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status };
}, method, url, body);

async function newStudent(browser, spec) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const touch = spec.width < 500;
    await presetStorage(page, { locale: 'ru', theme: spec.theme });
    await page.setViewport({ width: spec.width, height: spec.height, isMobile: touch, hasTouch: touch });
    const issues = watch(page);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const username = `${spec.name}_${tag}`;
    await apiFetch(page, 'POST', '/api/register/', { username, email: `${username}@example.com`, password: 'Learner-pass-123' });
    const me = await apiFetch(page, 'GET', '/api/me');
    if (!me.data?.id) throw new Error(`ученик ${spec.name} не зарегистрирован`);
    return { ...spec, page, issues, touch, id: me.data.id };
}

/** Нажатие тем способом, которым пользуется этот ученик: палец или клавиатура. */
async function press(student, selector, key = 'Enter') {
    const el = typeof selector === 'string'
        ? await student.page.waitForSelector(selector, { visible: true, timeout: 10000 })
        : selector;
    if (student.touch) {
        await el.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await el.tap();
    } else {
        await el.focus();
        await student.page.keyboard.press(key);
    }
    await sleep(60);
}

async function byText(student, text) {
    const handle = await student.page.waitForFunction((text) => [...document.querySelectorAll('button, a, summary')]
        .find((el) => el.getClientRects().length && el.textContent.trim() === text && !el.disabled), { timeout: 10000 }, text);
    return handle.asElement();
}
const pressText = async (student, text) => press(student, await byText(student, text));

async function dashboard(student) {
    await student.page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' });
    await settle(student.page);
    await student.page.waitForSelector('[data-testid="pilot-card"]');
}

/** Снимок изменённого экрана: без прокрутки вбок и с кнопками не меньше 44×44 на телефоне. */
async function screen(student, label, scope = 'main') {
    const { page } = student;
    await sleep(250);
    const found = await page.evaluate((scope) => {
        const root = document.querySelector(scope) || document.body;
        return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            small: [...root.querySelectorAll('button, summary, label')]
                .filter((el) => el.getClientRects().length && !el.closest('nav, footer'))
                .map((el) => ({ name: el.textContent.trim().slice(0, 24), rect: el.getBoundingClientRect() }))
                .filter((b) => b.rect.height < 43.5 || b.rect.width < 43.5)
                .map((b) => `${b.name} ${Math.round(b.rect.width)}×${Math.round(b.rect.height)}`),
        };
    }, scope);
    report.ok(`${student.name} ${label}: без прокрутки вбок`, found.overflow <= 0, String(found.overflow));
    if (student.touch) report.ok(`${student.name} ${label}: зоны нажатия 44×44`, !found.small.length, found.small.join('; '));
    await page.screenshot({ path: path.join(OUT, `mech-${student.name}-${label}.png`) });
}

const step = (code, name) => `[data-testid="pilot-card"] [data-skill="${code}"] [data-step="${name}"]`;

async function diagnostic(student, skill) {
    const { page } = student;
    const loaded = page.waitForResponse((r) => r.url().endsWith('/diagnostic') && r.request().method() === 'GET');
    await press(student, `${step(skill.code, 'diagnostic')} a`);
    const tasks = (await (await loaded).json()).tasks;
    for (const [n, task] of tasks.entries()) {
        await page.waitForFunction((title) => document.querySelector('h3')?.textContent === title, {}, task.title);
        const item = ITEMS.get(task.title);
        const wrong = student.wrongFirst && n === 0;
        if (item.options) {
            const index = (Number(item.correct_answer) + (wrong ? 1 : 0)) % item.options.length;
            await (await page.$$('.space-y-3 > div'))[index].click();
        } else {
            await page.type('input[type="text"]', wrong ? `${item.correct_answer}0` : item.correct_answer);
        }
        await pressText(student, n === tasks.length - 1 ? 'Завершить' : 'Далее');
    }
    await page.waitForFunction(() => document.body.textContent.includes('Диагностика завершена'));
    await pressText(student, 'Продолжить');
    await page.waitForSelector('[data-testid="pilot-card"]');
    await settle(page);
}

const text = (page, testid) => page.$eval(`[data-testid="${testid}"]`, (el) => el.textContent);

/** Только что появившийся вывод виден целиком и не лежит под прилипшей кнопкой. */
async function uncovered(student, label, testid) {
    await sleep(300);
    const box = await student.page.evaluate((testid) => {
        const block = document.querySelector(`[data-testid="${testid}"]`).getBoundingClientRect();
        const footer = document.querySelector('[data-testid="explorer-done"]').parentElement.getBoundingClientRect();
        return { top: Math.round(block.top), bottom: Math.round(block.bottom), footer: Math.round(footer.top), height: innerHeight };
    }, testid);
    report.ok(`${student.name} ${label}: ${testid} виден и не закрыт кнопкой`,
        box.bottom <= box.footer + 1 && box.bottom <= box.height && box.bottom > 0, JSON.stringify(box));
}

async function exploreLimits(student, label) {
    const { page } = student;
    for (const [tab, id] of [['Функция A', 'removable'], ['Функция B', 'jump']]) {
        if (id === 'jump') await pressText(student, tab);
        report.ok(`${student.name} ${label} ${id}: до нажатий значений и вывода нет`,
            (await text(page, 'value-left')) === 'слева: —' && !(await page.$(`[data-testid="limit-conclusion-${id}"]`)));
        for (let i = 0; i < 3; i += 1) {
            await press(student, '[data-testid="approach-left"]');
            await press(student, '[data-testid="approach-right"]');
        }
        await uncovered(student, label, id === 'jump' ? 'limit-comparison' : `limit-conclusion-${id}`);
        const conclusion = await text(page, `limit-conclusion-${id}`);
        report.ok(`${student.name} ${label} ${id}: вывод после подхода с обеих сторон`,
            conclusion.includes(id === 'jump' ? 'скачок' : 'устранимый'), conclusion);
        await screen(student, `${label}-${id}`);
    }
    const table = await text(page, 'limit-comparison');
    report.ok(`${student.name} ${label}: обе функции сравниваются рядом`,
        table.includes('устранимый') && table.includes('скачок') && table.includes('не определено'), table);
}

async function exploreSeries(student, label) {
    const { page } = student;
    report.ok(`${student.name} ${label}: до открытия членов суммы нулевые`,
        (await text(page, 'sum-A')) === '0' && (await text(page, 'sum-B')) === '0');
    report.ok(`${student.name} ${label}: сначала только по одному члену`,
        await page.$eval('[data-testid="add-10"]', (b) => b.disabled) && await page.$eval('[data-testid="add-100"]', (b) => b.disabled));
    await press(student, '[data-testid="add-1"]');
    report.ok(`${student.name} ${label}: первый член`, (await text(page, 'sum-A')) === '0,5' && (await text(page, 'sum-B')) === '0,1667');
    for (let i = 0; i < 4; i += 1) await press(student, '[data-testid="add-1"]');
    await uncovered(student, label, 'series-conclusion');
    for (let i = 0; i < 3; i += 1) await press(student, '[data-testid="add-100"]');
    const [a, b] = [await text(page, 'sum-A'), await text(page, 'sum-B')].map((v) => Number(v.replace(',', '.')));
    report.ok(`${student.name} ${label}: A растёт, B держится у 1/2`, a > 4.5 && b < 0.5 && b > 0.49, `${a} / ${b}`);
    report.ok(`${student.name} ${label}: вывод с обоснованием`, (await text(page, 'series-conclusion')).includes('A расходится'));
    await screen(student, label);
}

async function current(page, mode, after) {
    await page.waitForFunction((mode, after) => {
        const main = document.querySelector(`[data-testid="pilot-${mode}"]`);
        return main && main.getAttribute('data-task-id') !== after;
    }, { timeout: 10000 }, mode, String(after));
    return page.$eval(`[data-testid="pilot-${mode}"]`, (el) => ({
        id: el.getAttribute('data-task-id'),
        title: el.querySelector('form h1').textContent,
    }));
}

async function answer(student, title, wrong) {
    const { page } = student;
    const item = ITEMS.get(title);
    if (item.options) {
        const index = (Number(item.correct_answer) + (wrong ? 1 : 0)) % item.options.length;
        await press(student, `input[name="answer"][value="${index}"]`, 'Space');
    } else {
        await page.type('input[aria-label="Ваш ответ"]', wrong ? `${item.correct_answer}0` : item.correct_answer);
    }
    await pressText(student, 'Ответить');
}

async function walkSkill(student, pack, skill) {
    const { page, name } = student;
    const kind = skill.meta.explorer;
    await diagnostic(student, skill);

    await press(student, `${step(skill.code, 'practice')} a`);
    await page.waitForSelector('[data-testid="pilot-explorer"]', { visible: true });
    report.ok(`${name} ${kind}: практика начинается с исследования, задание ещё скрыто`,
        await page.$eval('[data-testid="pilot-practice"] form', (el) => el.hidden));
    await (kind === 'limits' ? exploreLimits : exploreSeries)(student, `practice-${kind}`);
    await pressText(student, 'К заданию →');

    let previous = null;
    const seen = [];
    for (let n = 0; n < 3; n += 1) {
        const task = await current(page, 'practice', previous);
        previous = task.id;
        seen.push(task.id);
        await answer(student, task.title, student.wrongFirst && n === 0);
        const verdict = await page.waitForSelector('[data-testid="pilot-verdict"]');
        const shown = await verdict.evaluate((el) => el.textContent);
        report.ok(`${name} ${kind} практика ${n + 1}: разбор после ответа`, shown.includes('Объяснение:'), shown);
        if (n === 0) await screen(student, `practice-${kind}-task`);
        await pressText(student, n === 2 ? 'Завершить' : 'Дальше');
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
    await pressText(student, 'К повторной проверке');

    previous = null;
    for (let n = 0; n < 2; n += 1) {
        const task = await current(page, 'recheck', previous);
        previous = task.id;
        const help = await page.evaluate(() => ({
            explorer: Boolean(document.querySelector('[data-testid="pilot-explorer"], [data-testid="explorer-open"]')),
            text: document.querySelector('[data-testid="pilot-recheck"]').textContent,
        }));
        report.ok(`${name} ${kind} проверка ${n + 1}: новое задание, без исследования и подсказок`,
            !help.explorer && !seen.includes(task.id) && !help.text.includes('Объяснение'), help.text);
        if (n === 0) await screen(student, `recheck-${kind}`);
        await answer(student, task.title, student.wrongFirst && n === 0);
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
    const passed = await page.$eval('[data-testid="pilot-transfer"]', (el) => el.getAttribute('data-passed'));
    report.ok(`${name} ${kind}: критерий по повторной проверке`, passed === String(!student.wrongFirst), passed);
    await screen(student, `summary-${kind}`);
    await pressText(student, 'На дашборд');
    await page.waitForSelector(`[data-skill="${skill.code}"] [data-testid="pilot-transfer"]`);
}

/** Восемь раундов: жмём варианты по порядку, пока раунд не закроется. */
async function playRounds(student) {
    const { page } = student;
    for (let round = 0; round < 8; round += 1) {
        await page.waitForFunction((n) => document.body.innerText.includes(`Раунд ${n} из 8`), { timeout: 10000 }, round + 1);
        for (let tries = 0; tries < 4; tries += 1) {
            const state = await page.evaluate(() => {
                const next = [...document.querySelectorAll('button')].find((b) => /^(Дальше|Завершить)$/.test(b.textContent.trim()));
                if (next) { next.click(); return 'next'; }
                const option = [...document.querySelectorAll('button[aria-pressed="false"]')].find((b) => !b.disabled);
                option?.click();
                return option ? 'tried' : 'none';
            });
            await sleep(120);
            if (state === 'next') break;
        }
    }
}

async function game(student, gameId, kind, verdictShouldPass) {
    const { page, name } = student;
    const before = (await apiFetch(page, 'GET', '/api/learning/pilot')).data;
    await page.goto(`${BASE}/games/${gameId}`, { waitUntil: 'domcontentloaded' });
    await pressText(student, 'Начать');
    await page.waitForSelector('[data-testid="explorer-done"]');
    await screen(student, `game-${kind}-start`, 'body');
    await (kind === 'limits' ? exploreLimits : exploreSeries)(student, `game-${kind}`);
    await pressText(student, 'К раундам →');
    await sleep(2000);
    if (kind === 'limits') {
        const ticks = await page.$$eval('.recharts-cartesian-axis-tick-value', (els) => els.map((e) => e.textContent));
        report.ok(`${name}: подписи осей короткие`, ticks.length > 0 && ticks.every((t) => t.length <= 8), ticks.join(' '));
    }
    await screen(student, `game-${kind}-round`, 'body');
    await playRounds(student);
    await pressText(student, 'Решить новый пример');
    await page.waitForSelector('[data-testid="transfer-check"]');
    await screen(student, `game-${kind}-transfer`, '[data-testid="transfer-check"]');
    const correct = { limits: 2, series: 3 }[kind];
    await press(student, `input[name="transfer"][value="${verdictShouldPass ? correct : 0}"]`, 'Space');
    await pressText(student, 'Проверить');
    const verdict = await page.$eval('[data-testid="transfer-verdict"]', (el) => el.getAttribute('data-correct'));
    report.ok(`${name} ${kind}: новый пример, одна попытка`,
        verdict === String(verdictShouldPass) && !(await page.$('[data-testid="transfer-check"] button[type="submit"]')), verdict);
    await screen(student, `game-${kind}-verdict`, '[data-testid="transfer-check"]');
    const after = (await apiFetch(page, 'GET', '/api/learning/pilot')).data;
    report.ok(`${name} ${kind}: задача после игры не меняет зачёт пилота`, JSON.stringify(after) === JSON.stringify(before));
}

async function walk(student) {
    const { page, name } = student;
    await dashboard(student);
    for (const [i, pack] of PACKS.entries()) {
        const skill = SKILLS[i];
        const card = `[data-testid="pilot-card"] [data-skill="${skill.code}"]`;
        await press(student, `${card} summary`);
        const about = await page.$eval(card, (el) => el.querySelector('[data-testid="pilot-about"]').textContent);
        report.ok(`${name} ${skill.code}: предпосылки, критерий и раздел курса на карточке`,
            about.includes(skill.meta.prerequisites[0]) && about.includes(skill.meta.criterion) && about.includes(skill.meta.course.title), about);
        const gameHref = { limits: '/games/limits-approach', series: '/games/series-filling' }[skill.meta.explorer];
        report.ok(`${name} ${skill.code}: с карточки есть ссылка на игру по теме`, Boolean(await page.$(`${card} a[href="${gameHref}"]`)));
        await (await page.$(card)).evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await screen(student, `card-${skill.meta.explorer}`, card);
        await walkSkill(student, pack, skill);
    }
    await screen(student, 'dashboard-done', '[data-testid="pilot-card"]');
    await game(student, 'limits-approach', 'limits', !student.wrongFirst);
    await game(student, 'series-filling', 'series', !student.wrongFirst);
    report.ok(`${name}: без ошибок страницы и CSP`, !student.issues.errors.length && !student.issues.csp.length, JSON.stringify(student.issues));
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    let admin;
    try {
        const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
        const students = [];
        for (const spec of STUDENTS.filter((s) => !only || only.includes(s.name))) students.push(await newStudent(browser, spec));
        const context = await browser.createBrowserContext();
        admin = await context.newPage();
        await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
        await admin.waitForSelector('input[type="password"]');
        await (await admin.$('input')).type(ADMIN.email);
        await admin.type('input[type="password"]', ADMIN.password);
        await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
        await sleep(800);
        const on = await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning',
            { enabled: false, rules: { users: students.map((s) => s.id) } });
        report.ok('флаг включён только для этих учеников', on.status === 200, JSON.stringify(on));
        for (const student of students) await walk(student);
    } finally {
        if (admin) await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning', { enabled: false, rules: {} }).catch(() => {});
        report.finish();
        await browser.close();
    }
})().catch((error) => { console.error(error); process.exit(1); });
