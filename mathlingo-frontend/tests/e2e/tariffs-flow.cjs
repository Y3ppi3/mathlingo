// Тарифы и платный доступ (ВКР-07) через настоящий интерфейс на тестовом адаптере:
// бесплатный ученик без Чубзика → сотрудник выдаёт доступ в админке → Чубзик есть;
// преподаватель без тарифа не заводит группу → личный тариф → отмена → вуз.
//   E2E_PILOT=1 AI_ALLOW_MOCK_PROVIDER=true RL_REGISTER_PER_IP=200 python local_stand.py
//   node tariffs-flow.cjs        (свежий стенд: маршруты ИИ создаются здесь)
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const PACK = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../../../mathlingo-backend/content_packs/pilot_derivatives.json'), 'utf8'));
const ITEMS = new Map(PACK.skills.flatMap((s) => s.tasks).map((t) => [t.title, t]));
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const tag = Date.now().toString(36);
const r = reporter('tariffs-flow');
const PANEL = '[data-testid="lesson-assistant"]';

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

async function newPage(browser, { width, theme }) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 900, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    page.issues = watch(page);
    return page;
}

async function register(browser, view, name) {
    const page = await newPage(browser, view);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const made = await apiFetch(page, 'POST', '/api/register/', { username: name, email: `${name}@example.com`, password: 'Learner-pass-123' });
    const me = await apiFetch(page, 'GET', '/api/me');
    r.ok(`регистрация ${name.split('_')[0]}`, made.status < 300 && !!me.data?.id, `${made.status} ${me.status}`);
    page.account = { name, email: `${name}@example.com`, id: me.data?.id };
    return page;
}

async function clickText(page, label) {
    const handle = await page.waitForFunction((v) => [...document.querySelectorAll('button, a')]
        .find((el) => el.textContent.trim() === v && !el.disabled), { timeout: 10000 }, label);
    await handle.asElement().click();
}

const textOf = (page, selector) => page.$eval(selector, (el) => el.textContent);
const waitText = (page, selector, part) => page.waitForFunction(
    (s, p) => document.querySelector(s)?.textContent.includes(p), { timeout: 10000 }, selector, part);

async function layout(page, id) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    r.ok(`${id}: страница не шире экрана`, overflow <= 0, String(overflow));
    await page.screenshot({ path: path.join(OUT, `tariffs-${id}.png`), fullPage: true });
}

async function practice(page) {
    const skill = (await apiFetch(page, 'GET', '/api/learning/pilot')).data.skills.find((s) => s.code === 'power_rule');
    const diagnostic = (await apiFetch(page, 'GET', `/gamification/skills/${skill.skill_id}/diagnostic`)).data;
    await apiFetch(page, 'POST', `/gamification/diagnostics/${diagnostic.id}/submit`, {
        answers: diagnostic.tasks.map((t) => ({ task_id: t.id, answer: ITEMS.get(t.title).correct_answer })),
    });
    return `${BASE}/subject/${skill.subject_id}/skill/${skill.skill_id}/practice`;
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    const admin = await newPage(browser, { width: 1280, theme: 'light' });
    await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('input[type="password"]');
    await (await admin.$$('input'))[0].type(ADMIN.email);
    await admin.type('input[type="password"]', ADMIN.password);
    await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
    await sleep(1200);
    const flag = (key, enabled) => adminFetch(admin, 'PUT', `/admin/feature-flags/${key}`, { enabled });
    const role = (id, name, organization) => adminFetch(admin, 'PUT', `/admin/learning/accounts/${id}/role`,
        { role: name, organization_name: organization ?? null });

    const conn = await adminFetch(admin, 'POST', '/admin/ai/connections', { provider: 'mock', name: `mock-${tag}`, params: {} });
    const model = await adminFetch(admin, 'POST', '/admin/ai/models', { connection_id: conn.data?.id, model_id: 'mock', display_name: 'mock' });
    const route = (purpose) => adminFetch(admin, 'PUT', `/admin/ai/routes/${purpose}`, { enabled: true, chain: [{ model: model.data?.id }] });
    const setup = [await route('hint'), await route('error_analysis'),
        await adminFetch(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'hybrid' }),
        await flag('adaptive_learning', true), await flag('ai_lessons', true), await flag('teacher_accounts', true)];
    r.ok('настройка: ИИ, пилот, кабинеты', setup.every((x) => x.status === 200), setup.map((x) => x.status).join());

    // Пока тарифы выключены, всё как раньше: раздела нет, Чубзик у всех.
    const student = await register(browser, { width: 375, theme: 'light' }, `pay_${tag}`);
    const lesson = await practice(student);
    await student.goto(lesson, { waitUntil: 'networkidle0' });
    await student.waitForSelector(PANEL);
    r.ok('тарифы выключены: Чубзик доступен', true);
    await student.goto(BASE + '/subscription', { waitUntil: 'networkidle0' });
    r.ok('тарифы выключены: раздела нет', !!(await student.$('[data-testid="feature-unavailable"]')));

    r.ok('флаг tariffs включён', (await flag('tariffs', true)).status === 200);
    await sleep(11000); // кэш флагов на сервере
    await student.goto(lesson, { waitUntil: 'networkidle0' });
    await student.waitForSelector('[data-testid="pilot-practice"]');
    await settle(student);
    r.ok('бесплатный ученик: Чубзика нет', !(await student.$(PANEL)));
    await student.click('[data-testid="profile-menu-button"]');
    await clickText(student, 'Тариф');
    await student.waitForSelector('[data-testid="tariff-plan"]');
    const plans = await student.$$eval('[data-testid="tariff-plan"]', (els) => els.map((el) => `${el.dataset.current}:${el.textContent}`));
    r.ok('два тарифа, текущий — бесплатный', plans.length === 2 && plans[0].startsWith('true:') && plans[1].startsWith('false:'), plans.join(' | '));
    const offers = await student.$$eval('[data-offer]', (els) => els.map((el) => el.textContent.replace(/\s/g, '')));
    r.ok('четыре срока, месяц — 300 ₽', offers.length === 4 && offers[0].includes('300₽'), offers.join(' | '));
    r.ok('кнопки оплаты нет, есть пояснение', !(await student.$$eval('main button, [data-testid="tariff-plan"] button', (b) => b.length))
        && (await textOf(student, 'body')).includes('Онлайн-оплаты пока нет'));
    for (const [width, theme] of [[375, 'light'], [375, 'dark'], [1280, 'light'], [1280, 'dark']]) {
        await student.setViewport({ width, height: 900 });
        await student.evaluate((t) => document.documentElement.classList.toggle('dark', t === 'dark'), theme);
        await settle(student);
        await layout(student, `free-${width}-${theme}`);
    }
    await student.setViewport({ width: 375, height: 900, isMobile: true, hasTouch: true });

    // Сотрудник выдаёт доступ через интерфейс.
    await admin.goto(BASE + '/admin/tariffs', { waitUntil: 'networkidle0' });
    await admin.waitForSelector('[data-testid="grant-account"]');
    await admin.type('[data-testid="grant-account"]', student.account.email);
    await admin.select('[data-testid="grant-code"]', 'student_3m');
    await admin.type('[data-testid="grant-document"]', 'Пилот, группа ИВТ');
    await clickText(admin, 'Выдать');
    await admin.waitForSelector(`[data-grant="${student.account.name}"][data-status="active"]`);
    r.ok('админка: доступ выдан и виден', true);
    await layout(admin, 'admin-1280');
    await admin.setViewport({ width: 375, height: 900 });
    await settle(admin);
    await layout(admin, 'admin-375');
    await admin.setViewport({ width: 1280, height: 900 });

    await student.goto(BASE + '/subscription', { waitUntil: 'networkidle0' });
    await student.waitForSelector('[data-testid="tariff-status"][data-paid="true"]');
    r.ok('ученик видит срок оплаты', (await textOf(student, '[data-testid="tariff-status"]')).includes('Оплачено до'));
    await student.goto(lesson, { waitUntil: 'networkidle0' });
    await student.waitForSelector(PANEL);
    await clickText(student, 'Подсказка Чубзика');
    await student.waitForSelector('[data-testid="lesson-assistant-reply"]');
    r.ok('платный ученик: Чубзик отвечает', true);

    // Преподаватель без тарифа.
    const tutor = await register(browser, { width: 375, theme: 'dark' }, `teach_${tag}`);
    r.ok('роль преподавателя', (await role(tutor.account.id, 'teacher')).status === 200);
    await tutor.goto(BASE + '/teacher', { waitUntil: 'networkidle0' });
    await tutor.waitForSelector('[data-testid="teacher-access"]');
    r.ok('без тарифа: причина и ссылка', (await textOf(tutor, '[data-testid="teacher-access"]')).includes('Нужен тариф преподавателя'));
    await tutor.type('form input', 'ИВТ-101');
    await clickText(tutor, 'Создать группу');
    await tutor.waitForSelector('[role="alert"]');
    r.ok('без тарифа: группа не создаётся, отказ понятен', (await textOf(tutor, '[role="alert"]')).includes('Нужен тариф преподавателя'));
    await layout(tutor, 'teacher-required-375');
    await clickText(tutor, 'Тарифы');
    await tutor.waitForSelector('[data-testid="tariff-plan"]');
    r.ok('преподавателю — свой тариф, дешевле', (await textOf(tutor, '[data-offer="teacher_1m"]')).includes('200'));

    const granted = await adminFetch(admin, 'POST', '/admin/learning/user-subscriptions',
        { account: tutor.account.email, code: 'teacher_1m', document: 'Счёт 1' });
    r.ok('личный тариф выдан', granted.status === 201, JSON.stringify(granted.data));
    await tutor.goto(BASE + '/teacher', { waitUntil: 'networkidle0' });
    await waitText(tutor, '[data-testid="teacher-access"]', 'Оплачено до');
    await tutor.type('form input', 'ИВТ-101');
    await clickText(tutor, 'Создать группу');
    await tutor.waitForFunction(() => /\/teacher\/groups\/\d+$/.test(location.pathname));
    const group = await tutor.evaluate(() => location.pathname);
    r.ok('с тарифом: группа создана', true);

    await adminFetch(admin, 'POST', `/admin/learning/user-subscriptions/${granted.data.id}/cancel`);
    await tutor.goto(BASE + group, { waitUntil: 'networkidle0' });
    await tutor.waitForSelector('[data-testid="teacher-access"]');
    r.ok('после отмены группа видна', (await textOf(tutor, 'h1')).includes('ИВТ-101'));
    await clickText(tutor, 'Создать ссылку').catch(() => {});
    const refused = await apiFetch(tutor, 'POST', `/api/teacher/groups/${group.split('/').pop()}/invites`);
    r.ok('после отмены новых приглашений нет', refused.status === 403 && refused.data?.detail?.code === 'subscription_required', JSON.stringify(refused));
    await layout(tutor, 'teacher-group-375');

    // Доступ от вуза.
    const uni = await register(browser, { width: 1280, theme: 'light' }, `uni_${tag}`);
    r.ok('представитель вуза', (await role(uni.account.id, 'university', `Вуз ${tag}`)).status === 200);
    const asked = await apiFetch(uni, 'POST', '/api/university/subscription/request', { seats: 2, months: 1 });
    const activated = await adminFetch(admin, 'POST', `/admin/learning/subscriptions/${asked.data?.history?.[0]?.id}/activate`, { document: 'Договор 1' });
    const organization = (await adminFetch(admin, 'GET', '/admin/learning/organizations')).data.find((o) => o.name === `Вуз ${tag}`);
    const added = await adminFetch(admin, 'PUT', `/admin/learning/organizations/${organization.id}/teachers`, { add: [tutor.account.id], remove: [] });
    r.ok('подписка вуза и преподаватель', activated.status === 200 && added.status === 200, `${activated.status} ${added.status}`);
    await tutor.goto(BASE + '/subscription', { waitUntil: 'networkidle0' });
    await tutor.waitForSelector('[data-testid="tariff-status"][data-paid="true"]');
    r.ok('преподаватель: доступ оплачивает вуз', (await textOf(tutor, '[data-testid="tariff-status"]')).includes(`Вуз ${tag}`));
    const allowed = await apiFetch(tutor, 'POST', `/api/teacher/groups/${group.split('/').pop()}/invites`);
    r.ok('с подпиской вуза приглашения снова есть', allowed.status === 201, String(allowed.status));
    await uni.goto(BASE + '/subscription', { waitUntil: 'networkidle0' });
    await uni.waitForSelector('[data-testid="tariff-status"][data-paid="true"]');
    r.ok('представитель вуза видит срок и ссылку в кабинет', !!(await uni.$('a[href="/university"]')));
    await layout(uni, 'university-1280');

    for (const page of [student, tutor, uni, admin]) {
        const issues = page.issues;
        r.ok('без ошибок страницы и CSP', !issues.errors.length && !issues.csp.length, JSON.stringify(issues));
    }
    for (const key of ['tariffs', 'ai_lessons', 'adaptive_learning', 'teacher_accounts']) await flag(key, false);
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
