// Онбординг, письма-приглашения, выход из группы, действия вуза и экран ролей
// (ВКР-02/04, docs/ONBOARDING.md, docs/ROLES.md) через настоящий интерфейс.
// 375×740 и 1280×900 в обеих темах. Письма принимает SMTP-приёмник этого
// сценария на 127.0.0.1:2525 — настоящие письма не отправляются.
//   E2E_PILOT=1 RL_REGISTER_PER_IP=200 SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_SECURITY=none \
//   SMTP_FROM=noreply@example.com FRONTEND_BASE_URL=http://127.0.0.1:8765 python local_stand.py
//   →  node onboarding-flow.cjs
const fs = require('fs');
const path = require('path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter } = require('./lib.cjs');
const { smtpSink, letterText, inbox } = require('./smtp-sink.cjs');

const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const PASSWORD = 'Learner-pass-123';
const tag = Date.now().toString(36);
const r = reporter('onboarding-flow');

async function newPage(browser, { width, height, theme }) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    page.issues = watch(page);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    return page;
}

const has = (page, value) => page.waitForFunction((v) => document.body.innerText.includes(v), { timeout: 10000 }, value);
const go = (page, to) => page.goto(to.startsWith('http') ? to : BASE + to, { waitUntil: 'networkidle0' });
const at_ = (page, pathname) => page.waitForFunction((p) => location.pathname === p, { timeout: 15000 }, pathname);

async function clickText(page, label) {
    const handle = await page.waitForFunction((v) => [...document.querySelectorAll('button, a')]
        .find((el) => el.textContent.trim() === v && !el.disabled), { timeout: 10000 }, label);
    await handle.asElement().click();
}

async function adminFetch(page, method, url, body) {
    return page.evaluate(async (method, url, body) => {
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
}

async function register(page, name, role) {
    const res = await apiFetch(page, 'POST', '/api/register/', { username: name, email: `${name}@example.com`, password: PASSWORD, ...(role ? { role } : {}) });
    if (res.status !== 200) throw new Error(`регистрация ${name}: ${res.status} ${JSON.stringify(res.data)}`);
    return (await apiFetch(page, 'GET', '/api/me')).data.id;
}

async function registerByForm(page, name) {
    await clickText(page, 'СтудентРешайте задания и отслеживайте прогресс');
    await clickText(page, 'Далее');
    await page.type('#username', name);
    await page.type('input[type="email"]', `${name}@example.com`);
    await page.type('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
}

/** Нет горизонтальной прокрутки, заголовок не под шапкой, управление не меньше 44 px. */
async function layout(page, id) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    const found = await page.evaluate(() => {
        const nav = document.querySelector('nav');
        const title = document.querySelector('main h1');
        const controls = [...document.querySelectorAll('main button, main select, main textarea, main input:not([type="checkbox"]):not([type="radio"]), main label:has(input[type="radio"]), main label:has(input[type="checkbox"])')]
            .filter((el) => el.getBoundingClientRect().width > 0);
        const small = controls.filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => `${el.tagName}:${el.textContent.trim().slice(0, 30)}`);
        return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            covered: nav && title ? Math.round(nav.getBoundingClientRect().bottom - title.getBoundingClientRect().top) : 0,
            small,
        };
    });
    r.ok(`${id}: вёрстка`, found.overflow <= 0 && found.covered <= 0 && found.small.length === 0, JSON.stringify(found));
    await page.screenshot({ path: path.join(OUT, `onb-${id.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
}

/** Диагностика с заведомо неверными ответами: план должен включить практику. */
async function diagnostic(page) {
    for (let i = 0; i < 12; i += 1) {
        await page.waitForFunction(() => /Вопрос \d+ из|Диагностика завершена/.test(document.body.innerText), { timeout: 10000 });
        if (await page.evaluate(() => document.body.innerText.includes('Диагностика завершена'))) break;
        const before = await page.evaluate(() => document.body.innerText.match(/Вопрос (\d+) из/)[1]);
        const input = await page.$('main input[type="text"]');
        if (input) await input.type('-1000');
        else await page.click('main .space-y-3 > div');
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^(Далее|Завершить)$/.test(b.textContent.trim())).click());
        await page.waitForFunction((n) => document.body.innerText.includes('Диагностика завершена')
            || document.body.innerText.match(/Вопрос (\d+) из/)?.[1] !== n, { timeout: 10000 }, before);
    }
    await clickText(page, 'Продолжить');
}

// Верные ответы — из набора пилота, по названию задания.
const KEY = new Map(JSON.parse(fs.readFileSync(path.join(__dirname, '../../../mathlingo-backend/content_packs/pilot_limits.json'), 'utf8'))
    .skills.flatMap((s) => s.tasks.map((t) => [t.title, String(t.correct_answer)])));

/** Отвечает верно на задание на экране: поле ввода или выбор по номеру. */
async function answerRight(page, title) {
    const answer = KEY.get(title);
    if (answer === undefined) throw new Error(`нет ответа для «${title}»`);
    const input = await page.$('main input[type="text"]');
    if (input) return input.type(answer);
    const radios = await page.$$('main input[type="radio"]');
    if (radios.length) return radios[Number(answer)].click();
    return (await page.$$('main .space-y-3 > div'))[Number(answer)].click();
}

/** Неверный ответ: другой вариант или заведомо неподходящий текст. */
async function answerWrong(page, title) {
    if (await page.$('main input[type="text"]')) return page.type('main input[type="text"]', '-1000');
    const radios = await page.$$('main input[type="radio"]');
    return radios[(Number(KEY.get(title)) + 1) % radios.length].click();
}

/** Проходит набор до итогового экрана. */
async function solveSet(page, mode, answer) {
    const set = `[data-testid="pilot-${mode}"]`;
    await page.waitForSelector(set);
    for (let i = 0; i < 8 && await page.$(set); i += 1) {
        // Перед первым заданием практики открыто исследование.
        if (await page.$('[data-testid="pilot-explorer"]:not([hidden])')) await clickText(page, 'Пропустить исследование');
        const id = await page.$eval(set, (el) => el.dataset.taskId);
        await answer(page, await page.$eval(`${set} form h1`, (el) => el.textContent.trim()));
        await clickText(page, 'Ответить');
        if (mode === 'practice') {
            await page.waitForSelector('[data-testid="pilot-verdict"]');
            await page.evaluate((set) => [...document.querySelectorAll(`${set} form button`)].pop().click(), set);
        }
        await page.waitForFunction((set, id) => document.querySelector(set)?.dataset.taskId !== id, { timeout: 10000 }, set, id);
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
}

/** Несданная проверка возвращает практику и проверку; норма дня не заполняется заново. */
async function retryPath(browser, view, at, n) {
    const page = await newPage(browser, view);
    await register(page, `again_${n}`);
    const limits = (await apiFetch(page, 'PUT', '/api/onboarding', { motive: 'gaps', level: 'beginner', daily_minutes: 5 }))
        .data.catalog.find((s) => s.name === 'Пределы');
    const skillId = limits.skills[0].skill_id;
    await apiFetch(page, 'PUT', '/api/onboarding', {
        motive: 'topic', result: 'check', level: 'intermediate', daily_minutes: 5, skill_ids: [skillId],
    });
    const diagnostic = (await apiFetch(page, 'GET', `/gamification/skills/${skillId}/diagnostic`)).data;
    await apiFetch(page, 'POST', `/gamification/diagnostics/${diagnostic.id}/submit`, {
        answers: diagnostic.tasks.map((t) => ({ task_id: t.id, answer: KEY.get(t.title), time_spent_ms: 1000 })),
    });

    await go(page, '/onboarding');
    await page.click('[data-testid="start-lesson"]');
    await solveSet(page, 'recheck', answerWrong);
    r.ok(`${at}: несданная проверка объяснена и предложен повтор`,
        Boolean(await page.$('[data-testid="pilot-retry-hint"]')) && Boolean(await page.$('[data-testid="pilot-retry"]')));
    await layout(page, `${at}-failed-check`);

    await go(page, '/onboarding');
    await page.waitForSelector('[data-testid="failed-check"]');
    const planned = (await apiFetch(page, 'GET', '/api/onboarding')).data.plan;
    r.ok(`${at}: план не завершён — снова практика`, !(await page.$('[data-testid="plan-done"]'))
        && planned.next.kind === 'practice' && planned.next.retry, JSON.stringify(planned.next));
    r.ok(`${at}: выбранная норма дня не заполняется заново`, Boolean(await page.$('[data-testid="today-done"]')),
        JSON.stringify([planned.today_minutes, planned.next_date]));
    await layout(page, `${at}-retry-plan`);

    await page.click('[data-testid="start-lesson"]');
    await page.waitForSelector('[data-testid="pilot-practice"]');
    r.ok(`${at}: повторная практика открывается из плана`, await page.evaluate(() => location.search === '?retry=1'));
    await solveSet(page, 'practice', answerRight);
    await clickText(page, 'К повторной проверке');
    await solveSet(page, 'recheck', answerRight);
    const outcome = await page.$eval('[data-testid="pilot-transfer"]', (el) => [el.dataset.passed, el.textContent]);
    r.ok(`${at}: пересдача засчитана и не названа решением нового примера`,
        outcome[0] === 'true' && outcome[1].includes('при повторной попытке') && !(await page.$('[data-testid="pilot-retry"]')), outcome.join(' '));
    await go(page, '/onboarding');
    await page.waitForSelector('[data-testid="plan-done"]');
    r.ok(`${at}: после пересдачи план завершён`,
        await page.$eval('[data-testid="plan-skill"]', (el) => el.dataset.status === 'passed'));
    clean(at, 'пересдача', page);
    await page.browserContext().close();
}

/** «Средний» уровень и безошибочная диагностика: практика не нужна, сразу проверка. */
async function skipPracticePath(browser, view, at, n) {
    const page = await newPage(browser, view);
    await register(page, `sharp_${n}`);
    const limits = (await apiFetch(page, 'PUT', '/api/onboarding', { motive: 'gaps', level: 'beginner', daily_minutes: 20 }))
        .data.catalog.find((s) => s.name === 'Пределы');
    await apiFetch(page, 'PUT', '/api/onboarding', {
        motive: 'topic', result: 'check', level: 'intermediate', daily_minutes: 20, skill_ids: [limits.skills[0].skill_id],
    });
    await go(page, '/onboarding');
    await page.click('[data-testid="take-diagnostic"]');
    for (let i = 0; i < 6; i += 1) {
        await page.waitForFunction(() => /Вопрос \d+ из|Диагностика завершена/.test(document.body.innerText), { timeout: 10000 });
        if (await page.evaluate(() => document.body.innerText.includes('Диагностика завершена'))) break;
        const before = await page.evaluate(() => document.body.innerText.match(/Вопрос (\d+) из/)[1]);
        await answerRight(page, await page.$eval('main h3', (el) => el.textContent.trim()));
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^(Далее|Завершить)$/.test(b.textContent.trim())).click());
        await page.waitForFunction((v) => document.body.innerText.includes('Диагностика завершена')
            || document.body.innerText.match(/Вопрос (\d+) из/)?.[1] !== v, { timeout: 10000 }, before);
    }
    await clickText(page, 'Продолжить');
    await page.waitForSelector('[data-testid="start-lesson"]');
    await page.click('[data-testid="start-lesson"]');
    await page.waitForSelector('[data-testid="pilot-recheck"]');
    r.ok(`${at}: без ошибок в диагностике занятие начинается с проверки`, await page.evaluate(() => location.search === '?skip=practice'));
    for (let i = 0; i < 4; i += 1) {
        const task = await page.$('[data-testid="pilot-recheck"]');
        if (!task) break;
        const id = await page.$eval('[data-testid="pilot-recheck"]', (el) => el.dataset.taskId);
        await answerRight(page, await page.$eval('[data-testid="pilot-recheck"] h1', (el) => el.textContent.trim()));
        await clickText(page, 'Ответить');
        await page.waitForFunction((v) => document.querySelector('[data-testid="pilot-recheck"]')?.dataset.taskId !== v, { timeout: 10000 }, id);
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
    await go(page, '/onboarding');
    await page.waitForSelector('[data-testid="plan-done"]');
    r.ok(`${at}: после проверки план завершён, практика отмечена ненужной`,
        await page.$eval('[data-testid="plan-skill"]', (el) => el.dataset.status === 'passed' && el.innerText.includes('практика не нужна')));
    clean(at, 'уверенный ученик', page);
    await page.browserContext().close();
}

const clean = (at, name, page) => r.ok(`${at}: ${name} — без ошибок страницы и CSP`,
    !page.issues.errors.length && !page.issues.csp.length, JSON.stringify(page.issues));

async function run(browser, admin, view) {
    const { width, theme } = view;
    const at = `${width}-${theme}`;
    const n = `${tag}_${width}${theme[0]}`;

    // ---- онбординг: регистрация через форму ведёт к нему
    const student = await newPage(browser, view);
    await go(student, '/register');
    await registerByForm(student, `onb_${n}`);
    await at_(student, '/onboarding');
    await has(student, 'Зачем вы изучаете математику?');
    r.ok(`${at}: после регистрации ученик попадает на онбординг`, true);
    await layout(student, `${at}-motive`);
    await student.click('[data-motive="exam"]');
    await has(student, 'Какие темы будут на проверке?');
    const boxes = await student.$$('input[type="checkbox"][name="skill"]');
    r.ok(`${at}: предложены все восемь тем с полным покрытием`, boxes.length === 8, String(boxes.length));
    await boxes[0].click();
    await boxes[1].click();
    await layout(student, `${at}-goal`);
    await clickText(student, 'Дальше');
    await clickText(student, '10 мин');
    // Срок — завтра: в 10 минут в день план не уложится.
    await student.$eval('input[type="date"]', (el) => {
        const d = new Date(Date.now() + 86400000);
        const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await layout(student, `${at}-pace`);
    await clickText(student, 'Сохранить и продолжить');
    await student.waitForSelector('[data-testid="pending-diagnostics"]');
    await layout(student, `${at}-diagnostic`);
    // Две темы — две диагностики; после каждой возвращаемся в онбординг.
    for (let i = 0; i < 2; i += 1) {
        await student.click('[data-testid="take-diagnostic"]');
        await diagnostic(student);
        await at_(student, '/onboarding');
        await student.waitForSelector(i === 0 ? '[data-testid="take-diagnostic"]' : '[data-testid="plan"]');
    }
    r.ok(`${at}: после диагностик показан план`, true);
    const days = await student.$$eval('[data-testid="plan-day"]', (els) => els.length);
    r.ok(`${at}: в плане есть дни первой недели и конфликт срока с темпом`,
        days > 0 && await student.$('[data-testid="plan-conflict"]') !== null, String(days));
    await layout(student, `${at}-plan`);
    await student.reload({ waitUntil: 'networkidle0' });
    r.ok(`${at}: после перезагрузки план тот же`, await student.$$eval('[data-testid="plan-day"]', (els) => els.length) === days);
    await student.click('[data-testid="plan-conflict"] button');
    await student.waitForFunction(() => !document.querySelector('[data-testid="plan-conflict"]'), { timeout: 10000 });
    r.ok(`${at}: увеличенный темп снимает конфликт`, true);
    await student.click('[data-testid="start-lesson"]');
    await student.waitForSelector('[data-testid="pilot-practice"]');
    r.ok(`${at}: «Начать занятие» открывает практику без пилотного флага`, true);
    await go(student, '/dashboard');
    await student.waitForSelector('[data-testid="plan-card"]');
    r.ok(`${at}: на дашборде карточка плана`, true);
    await layout(student, `${at}-dashboard`).catch((e) => r.ok(`${at}: дашборд`, false, String(e)));

    await skipPracticePath(browser, view, at, n);
    await retryPath(browser, view, at, n);

    // ---- преподаватель: письмо-приглашение
    const teacher = await newPage(browser, view);
    const teacherId = await register(teacher, `prof_${n}`, 'teacher');
    const group = (await apiFetch(teacher, 'POST', '/api/teacher/groups', { name: `ИВТ-${n}` })).data;
    await go(teacher, `/teacher/groups/${group.id}`);
    await teacher.type('[data-testid="invite-emails"]', `mail_${n}@example.com`);
    await layout(teacher, `${at}-email`);
    await clickText(teacher, 'Отправить письма');
    await teacher.waitForSelector('[data-testid="email-result"]');
    const letter = inbox.find((m) => m.to === `mail_${n}@example.com`);
    const link = letter && letterText(letter.raw).match(/http:\/\/\S+\/join#code=[A-Za-z0-9_-]+/)?.[0];
    r.ok(`${at}: письмо дошло до приёмника и содержит ссылку`, !!link, letter ? letterText(letter.raw).slice(0, 200) : 'нет письма');

    // ---- по ссылке из письма: регистрация → вступление → онбординг
    const fresh = await newPage(browser, view);
    await go(fresh, link);
    await clickText(fresh, 'Регистрация');
    await at_(fresh, '/register');
    await registerByForm(fresh, `mail_${n}`);
    await at_(fresh, '/join');
    await clickText(fresh, 'Вступить в группу');
    await has(fresh, 'Вы вступили в группу.');
    await clickText(fresh, 'Составить учебный план');
    await at_(fresh, '/onboarding');
    r.ok(`${at}: после вступления по приглашению — онбординг`, true);
    await clickText(fresh, 'На дашборд');
    await at_(fresh, '/dashboard');
    r.ok(`${at}: онбординг можно отложить`, true);

    // ---- админка: роли и вуз
    const rep = await newPage(browser, view);
    await register(rep, `uni_${n}`);
    await admin.setViewport({ width, height: view.height });
    await go(admin, '/admin/roles');
    await admin.waitForSelector('[data-testid="roles-search"]');
    await admin.type('[data-testid="roles-search"]', `uni_${n}`);
    await clickText(admin, 'Найти');
    await admin.waitForSelector(`[data-account="uni_${n}"]`);
    await admin.select(`[data-account="uni_${n}"] select`, 'university');
    // Отказ сервера виден на экране, а не проглатывается как успех.
    await admin.click(`[data-account="uni_${n}"] button`);
    await has(admin, "Укажите название вуза.");
    r.ok(`${at}: без названия вуза админка показывает причину отказа`, true);
    await admin.type(`[data-account="uni_${n}"] input`, `Вуз ${n}`);
    await admin.click(`[data-account="uni_${n}"] button`);
    await admin.waitForSelector(`[data-organization="Вуз ${n}"] select`);
    await admin.select(`[data-organization="Вуз ${n}"] select`, String(teacherId));
    await admin.waitForFunction((org, who) => document.querySelector(`[data-organization="${org}"]`)?.innerText.includes(who),
        { timeout: 10000 }, `Вуз ${n}`, `prof_${n}`);
    r.ok(`${at}: в админке назначены представитель вуза и преподаватель`, true);
    const overflow = await admin.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    r.ok(`${at}: экран ролей без горизонтальной прокрутки`, overflow <= 0, String(overflow));
    await admin.screenshot({ path: path.join(OUT, `onb-${at}-admin-roles.png`), fullPage: true });

    // ---- вуз: переименовать, назначить, отозвать; имён учеников нет
    await go(rep, '/university');
    await rep.waitForSelector('[data-testid="organization-group"]');
    await rep.click('[data-testid="organization-group"]');
    await rep.waitForSelector('form input[maxlength="120"]');
    r.ok(`${at}: вуз не видит имён учеников`, await rep.evaluate((s) => !document.body.innerText.includes(s), `mail_${n}`));
    await rep.$eval('form input[maxlength="120"]', (el) => el.select());
    await rep.type('form input[maxlength="120"]', `Поток-${n}`);
    await clickText(rep, 'Переименовать');
    await rep.waitForFunction((name) => document.querySelector('main h1')?.textContent.startsWith(name), { timeout: 10000 }, `Поток-${n}`);
    await rep.waitForFunction(() => document.querySelectorAll('main select option').length > 1);
    await rep.select('main select', 'game:slope-field');
    await clickText(rep, 'Назначить');
    await rep.waitForSelector('[data-testid="assignment"]');
    await layout(rep, `${at}-university-group`);
    await go(fresh, '/dashboard');
    await fresh.waitForSelector('[data-testid="plan-card-assignment"]');
    r.ok(`${at}: назначение преподавателя видно в карточке плана`, true);
    const mine = (await apiFetch(fresh, 'GET', '/api/learning/assignments')).data;
    r.ok(`${at}: назначение вуза дошло до ученика`, mine.length === 1, JSON.stringify(mine).slice(0, 200));
    await clickText(rep, 'Отозвать');
    await rep.waitForFunction(() => !document.querySelector('[data-testid="assignment"]'), { timeout: 10000 });
    r.ok(`${at}: вуз переименовал группу, назначил и отозвал задание`, true);

    // ---- выход из группы
    await go(fresh, '/profile/settings');
    await fresh.waitForSelector('[data-testid="my-group"] button');
    await fresh.$eval('[data-testid="my-group"]', (el) => el.scrollIntoView({ block: 'center' }));
    const box = await fresh.$eval('[data-testid="my-group"] button', (el) => el.getBoundingClientRect().height);
    await fresh.screenshot({ path: path.join(OUT, `onb-${at}-my-group.png`) });
    await clickText(fresh, 'Выйти из группы');
    await clickText(fresh, 'Подтвердить выход');
    await has(fresh, 'Вы вышли из группы.');
    const after = (await apiFetch(fresh, 'GET', '/api/account/group')).data;
    r.ok(`${at}: ученик вышел из группы (кнопка ≥ 44 px)`, after.group === null && box >= 43.5, `${box} ${JSON.stringify(after)}`);

    for (const [name, page] of [['ученик', student], ['преподаватель', teacher], ['новичок', fresh], ['вуз', rep], ['админ', admin]]) clean(at, name, page);
    for (const page of [student, teacher, fresh, rep]) await page.browserContext().close();
}

(async () => {
    const sink = await smtpSink();
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    const admin = await newPage(browser, { width: 1280, height: 900, theme: 'light' });
    await go(admin, '/admin/login');
    await admin.waitForSelector('input[type="password"]');
    await (await admin.$$('input'))[0].type(ADMIN.email);
    await admin.type('input[type="password"]', ADMIN.password);
    await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
    await sleep(1200);
    const flag = (key, enabled) => adminFetch(admin, 'PUT', `/admin/feature-flags/${key}`, { enabled });

    // Флаг onboarding выключен: регистрация как раньше, карточки нет.
    await flag('onboarding', false);
    await flag('teacher_accounts', true);
    const guest = await newPage(browser, { width: 375, height: 740, theme: 'light' });
    await go(guest, '/register');
    await registerByForm(guest, `plain_${tag}`);
    await has(guest, 'Вы зарегистрированы!');
    r.ok('без флага onboarding регистрация никуда не уводит', await guest.evaluate(() => location.pathname === '/register'));
    await go(guest, '/dashboard');
    r.ok('без флага на дашборде нет карточки плана', await guest.$('[data-testid="plan-card"]') === null);
    await go(guest, '/onboarding');
    await guest.waitForSelector('[data-testid="feature-unavailable"]');
    r.ok('без флага /onboarding недоступен', true);
    await guest.browserContext().close();

    r.ok('флаг onboarding включён', (await flag('onboarding', true)).status === 200);
    await sleep(500);
    for (const [width, height] of [[375, 740], [1280, 900]]) {
        for (const theme of ['light', 'dark']) await run(browser, admin, { width, height, theme });
    }
    await flag('onboarding', false);
    await flag('teacher_accounts', false);
    r.finish();
    await browser.close();
    sink.close();
})().catch((e) => { console.error(e); r.finish(); process.exit(1); });
