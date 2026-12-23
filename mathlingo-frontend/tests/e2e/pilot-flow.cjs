// Пилот по производным (docs/ADAPTIVE_LEARNING.md): дашборд → диагностика →
// практика с разбором → повторная проверка → дашборд, два ученика.
//
//   E2E_PILOT=1 python tests/e2e/local_stand.py     # стенд с учебным набором
//   node tests/e2e/pilot-flow.cjs
//
// Ученик A ошибается в первом задании каждого набора (на телефоне), ученик B
// решает всё верно (широкий экран, тёмная тема, с назначением преподавателя).
// Флаг adaptive_learning включается только для этих двух аккаунтов и в конце
// выключается.
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const PACK = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../../../mathlingo-backend/content_packs/pilot_derivatives.json'), 'utf8'));
const ITEMS = new Map(PACK.skills.flatMap((s) => s.tasks).map((t) => [t.title, t]));
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const tag = Date.now().toString(36);
const report = reporter('pilot-flow');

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

// Отдельный контекст на участника: свои куки и хранилище.
async function newPage(browser, { width, theme }) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await presetStorage(page, { locale: 'ru', theme });
    await page.setViewport({ width, height: 900 });
    page.issues = watch(page);
    return page;
}

async function newStudent(browser, name, view) {
    const page = await newPage(browser, view);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const username = `${name}_${tag}`;
    await apiFetch(page, 'POST', '/api/register/', { username, email: `${username}@example.com`, password: 'Learner-pass-123' });
    const me = await apiFetch(page, 'GET', '/api/me');
    if (!me.data?.id) throw new Error(`ученик ${name} не зарегистрирован`);
    return { page, name, id: me.data.id };
}

async function dashboard(page) {
    await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' });
    await settle(page);
}

const WALKED = ['power_rule', 'derivative_at_point'];
const step = (code, name) => `[data-testid="pilot-card"] [data-skill="${code}"] [data-step="${name}"]`;
const stepState = (page, code, name) => page.$eval(step(code, name), (el) => el.getAttribute('data-step-state'));
const stepText = (page, code, name) => page.$eval(step(code, name), (el) => el.textContent);

async function clickText(page, text) {
    const handle = await page.waitForFunction((text) => [...document.querySelectorAll('button, a')]
        .find((el) => el.textContent.trim() === text && !el.disabled), { timeout: 10000 }, text);
    await handle.asElement().click();
}

/** Горизонтальная прокрутка и заголовок задания под шапкой — ошибки вёрстки. */
async function layout(page, id) {
    const found = await page.evaluate(() => {
        const nav = document.querySelector('nav');
        const main = document.querySelector('main h1, main p, h3');
        return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            covered: nav && main ? nav.getBoundingClientRect().bottom - main.getBoundingClientRect().top : 0,
        };
    });
    report.ok(id, found.overflow <= 0 && found.covered <= 0, JSON.stringify(found));
    await page.screenshot({ path: path.join(OUT, `pilot-${id.replace(/[^a-z0-9]+/gi, '-')}.png`) });
}

async function diagnostic(student, code, wrongFirst, ids) {
    const { page } = student;
    const loaded = page.waitForResponse((r) => r.url().endsWith('/diagnostic') && r.request().method() === 'GET');
    await page.click(`${step(code, 'diagnostic')} a`);
    const tasks = (await (await loaded).json()).tasks;
    ids.diagnostic = tasks.map((t) => t.id);
    for (const [n, task] of tasks.entries()) {
        await page.waitForFunction((title) => document.querySelector('h3')?.textContent === title, {}, task.title);
        if (n === 0) {
            const clear = await page.evaluate(() => {
                const counter = [...document.querySelectorAll('div')].find((el) => el.textContent.startsWith('Вопрос ') && !el.children.length);
                const box = counter.getBoundingClientRect();
                return counter.contains(document.elementFromPoint(box.left + 4, box.top + box.height / 2));
            });
            report.ok(`${student.name} ${code}: шапка не перекрывает вопрос диагностики`, clear);
            await page.screenshot({ path: path.join(OUT, `pilot-${student.name}-${code}-diagnostic.png`) });
        }
        const item = ITEMS.get(task.title);
        const wrong = wrongFirst && n === 0;
        if (item.options) {
            const index = (Number(item.correct_answer) + (wrong ? 1 : 0)) % item.options.length;
            await (await page.$$('.space-y-3 > div'))[index].click();
        } else {
            await page.type('input[type="text"]', wrong ? `${item.correct_answer}0` : item.correct_answer);
        }
        await clickText(page, n === tasks.length - 1 ? 'Завершить' : 'Далее');
    }
    await page.waitForFunction(() => document.body.textContent.includes('Диагностика завершена'));
    await clickText(page, 'Продолжить');
    await page.waitForSelector('[data-testid="pilot-card"]');
    await settle(page);
}

/** Текущее задание страницы набора: id, ключ и выбор ответа. */
async function current(page, mode, after) {
    await page.waitForFunction((mode, after) => {
        const main = document.querySelector(`[data-testid="pilot-${mode}"]`);
        return main && main.getAttribute('data-task-id') !== after;
    }, { timeout: 10000 }, mode, String(after));
    return page.$eval(`[data-testid="pilot-${mode}"]`, (el) => ({
        id: el.getAttribute('data-task-id'),
        title: el.querySelector('h1').textContent,
        verdict: Boolean(el.querySelector('[data-testid="pilot-verdict"]')),
        text: el.textContent,
    }));
}

async function answer(page, title, wrong) {
    const item = ITEMS.get(title);
    if (item.options) {
        const index = (Number(item.correct_answer) + (wrong ? 1 : 0)) % item.options.length;
        await page.click(`input[name="answer"][value="${index}"]`);
    } else {
        await page.type('input[aria-label="Ваш ответ"]', wrong ? `${item.correct_answer}0` : item.correct_answer);
    }
    await clickText(page, 'Ответить');
}

const mastery = async (page, skillId) => (await apiFetch(page, 'GET', `/gamification/skills/${skillId}/mastery`)).data;

async function practice(student, skill, wrongFirst, ids) {
    const { page, name } = student;
    const at = `${name} ${skill.code}`;
    await page.click(`${step(skill.code, 'practice')} a`);
    ids.practice = [];
    let previous = null;
    for (let n = 0; n < 4; n += 1) {
        const task = await current(page, 'practice', previous);
        previous = task.id;
        ids.practice.push(Number(task.id));
        report.ok(`${at} практика ${n + 1}: разбора нет до ответа`, !task.verdict && !task.text.includes('Объяснение:'));
        const wrong = wrongFirst && n === 0;
        await answer(page, task.title, wrong);
        const verdict = await page.waitForSelector('[data-testid="pilot-verdict"]');
        const shown = await verdict.evaluate((el) => ({ text: el.textContent, correct: el.getAttribute('data-correct') }));
        report.ok(`${at} практика ${n + 1}: разбор после ответа`,
            shown.correct === String(!wrong) && shown.text.includes('Объяснение:'), JSON.stringify(shown));
        if (wrong) {
            await layout(page, `${name} ${skill.code} explanation`);
            const before = await mastery(page, skill.skill_id);
            await clickText(page, 'Решить ещё раз');
            report.ok(`${at}: предупреждение о повторе`, await page.$('[data-testid="pilot-repeat"]'));
            await answer(page, task.title, false);
            await page.waitForSelector('[data-testid="pilot-verdict"][data-correct="true"]');
            const after = await mastery(page, skill.skill_id);
            report.ok(`${at}: повтор после разбора не меняет освоение`,
                after.sample_size === before.sample_size && JSON.stringify(after.factors) === JSON.stringify(before.factors),
                JSON.stringify({ before, after }));
        }
        await clickText(page, n === 3 ? 'Завершить' : 'Дальше');
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
}

async function recheck(student, skill, wrongFirst, ids) {
    const { page, name } = student;
    const at = `${name} ${skill.code}`;
    await clickText(page, 'К повторной проверке');
    ids.recheck = [];
    let previous = null;
    for (let n = 0; n < 3; n += 1) {
        let task = await current(page, 'recheck', previous);
        if (n === 1) {
            await page.reload({ waitUntil: 'domcontentloaded' });
            const resumed = await current(page, 'recheck', null);
            report.ok(`${at}: после перезагрузки то же задание`, resumed.id === task.id);
            task = resumed;
        }
        previous = task.id;
        ids.recheck.push(Number(task.id));
        report.ok(`${at} проверка ${n + 1}: без разбора и оценки`,
            !task.verdict && !/Объяснение:|Верно|Неверно/.test(task.text), task.text);
        await answer(page, task.title, wrongFirst && n === 0);
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
    const score = await page.$eval('[data-testid="pilot-score"]', (el) => el.textContent);
    report.ok(`${at}: итог проверки`, score.includes(`${wrongFirst ? 2 : 3} из 3`), score);
    report.ok(`${at}: пересдачи нет`, !(await page.$('form')));
}

async function walk(student, wrongFirst) {
    const { page, name } = student;
    await dashboard(page);
    await page.waitForSelector('[data-testid="pilot-card"]');
    await layout(page, `${name} dashboard`);
    // Темы, опирающиеся на непройденные, свёрнуты.
    await page.click('[data-testid="pilot-show-all"]');
    const { skills } = (await apiFetch(page, 'GET', '/api/learning/pilot')).data;
    // Пределы и ряды проходит pilot-mechanics.cjs; здесь — два навыка производных.
    const derivatives = skills.filter((s) => WALKED.includes(s.code));
    report.ok(`${name}: на дашборде оба навыка производных`, derivatives.map((s) => s.code).join() === 'power_rule,derivative_at_point');
    for (const skill of derivatives) {
        const ids = {};
        const states = [];
        for (const s of ['diagnostic', 'practice', 'recheck']) states.push(await stepState(page, skill.code, s));
        report.ok(`${name} ${skill.code}: свой прогресс с нуля`, states.join() === 'current,locked,locked', states.join());

        await diagnostic(student, skill.code, wrongFirst, ids);
        report.ok(`${name} ${skill.code}: после диагностики открыта практика`,
            await stepState(page, skill.code, 'practice') === 'current');
        await practice(student, skill, wrongFirst, ids);
        await recheck(student, skill, wrongFirst, ids);
        const seen = new Set([...ids.diagnostic, ...ids.practice]);
        report.ok(`${name} ${skill.code}: проверка на новых заданиях`,
            ids.recheck.length === 3 && ids.recheck.every((id) => !seen.has(id)), JSON.stringify(ids));

        await clickText(page, 'На дашборд');
        await page.waitForSelector('[data-testid="pilot-card"]');
        await settle(page);
        const done = await stepText(page, skill.code, 'recheck');
        report.ok(`${name} ${skill.code}: дашборд показывает итог`, done.includes(`${wrongFirst ? 2 : 3} из 3`), done);
        const state = await mastery(page, skill.skill_id);
        // 3 диагностики + 4 практики + 3 проверки; повтор после разбора не входит.
        report.ok(`${name} ${skill.code}: освоение по самостоятельным ответам`,
            state.sample_size === 10 && state.factors.accuracy === (wrongFirst ? 0.7 : 1), JSON.stringify(state));
    }
    await layout(page, `${name} dashboard done`);
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    let admin;
    let assignmentId;
    try {
        const a = await newStudent(browser, 'pilot_a', { width: 375, theme: 'light' });
        const b = await newStudent(browser, 'pilot_b', { width: 1440, theme: 'dark' });
        admin = await newPage(browser, { width: 1440, theme: 'light' });
        await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
        await admin.waitForSelector('input[type="password"]');
        await (await admin.$('input')).type(ADMIN.email);
        await admin.type('input[type="password"]', ADMIN.password);
        await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
        await sleep(800);

        // Флаг выключен: ни карточки, ни API, прямой адрес не открывается.
        await dashboard(a.page);
        report.ok('без флага карточки нет', !(await a.page.$('[data-testid="pilot-card"]')));
        report.ok('без флага API отвечает 404', (await apiFetch(a.page, 'GET', '/api/learning/pilot')).status === 404);
        await a.page.goto(BASE + '/subject/1/skill/1/practice', { waitUntil: 'domcontentloaded' });
        report.ok('без флага прямой адрес закрыт', await a.page.waitForSelector('[data-testid="feature-unavailable"]'));

        const on = await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning',
            { enabled: false, rules: { users: [a.id, b.id] } });
        report.ok('флаг включён для двух учеников', on.status === 200, JSON.stringify(on));
        const task = await adminFetch(admin, 'POST', '/admin/learning/assignments',
            { target_type: 'user', target_id: b.id, content_type: 'game', content_id: 'number-line' });
        report.ok('назначение преподавателя создано', task.status < 300, JSON.stringify(task));
        assignmentId = task.data?.id;

        await walk(a, true);
        await dashboard(b.page);
        await b.page.waitForSelector('[data-testid="pilot-assignment"]');
        report.ok('назначение преподавателя выше шагов пилота', await b.page.$eval('[data-testid="pilot-card"]', (card) => {
            const note = card.querySelector('[data-testid="pilot-assignment"]');
            return Boolean(note.compareDocumentPosition(card.querySelector('[data-skill]')) & Node.DOCUMENT_POSITION_FOLLOWING);
        }));
        await walk(b, false);

        for (const [student, correct] of [[a, 2], [b, 3]]) {
            const { skills } = (await apiFetch(student.page, 'GET', '/api/learning/pilot')).data;
            report.ok(`${student.name}: результаты не смешаны`,
                skills.filter((s) => WALKED.includes(s.code)).every((s) => s.recheck.correct === correct),
                JSON.stringify(skills.map((s) => s.recheck)));
            report.ok(`${student.name}: без ошибок страницы и CSP`,
                !student.page.issues.errors.length && !student.page.issues.csp.length, JSON.stringify(student.page.issues));
        }
        console.log('ID учеников:', a.id, b.id);
    } finally {
        // Стенд общий для сценариев: действующих назначений после себя не оставляем.
        if (assignmentId) await adminFetch(admin, 'POST', `/admin/learning/assignments/${assignmentId}/withdraw`).catch(() => {});
        if (admin) await adminFetch(admin, 'PUT', '/admin/feature-flags/adaptive_learning', { enabled: false, rules: {} }).catch(() => {});
        report.finish();
        await browser.close();
    }
})().catch((error) => { console.error(error); process.exit(1); });
