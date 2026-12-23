// Кабинет преподавателя (ВКР-02, docs/ROLES.md) через настоящий интерфейс:
// регистрация преподавателя → группа → ссылка → ученик вступает → назначение;
// чужой преподаватель, ученик и представитель вуза; выключенный флаг.
// 375×740 и 1280×900 в обеих темах. Стенду нужен RL_REGISTER_PER_IP=200.
//   RL_REGISTER_PER_IP=200 python local_stand.py  →  node teacher-flow.cjs
const path = require('path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter } = require('./lib.cjs');

const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const PASSWORD = 'Learner-pass-123';
const tag = Date.now().toString(36);
const r = reporter('teacher-flow');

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

/** Регистрация ученика через форму (со страницы /register). */
async function registerByForm(page, name) {
    await clickText(page, 'СтудентРешайте задания и отслеживайте прогресс');
    await clickText(page, 'Далее');
    await page.type('#username', name);
    await page.type('input[type="email"]', `${name}@example.com`);
    await page.type('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
}

async function register(page, name) {
    const res = await apiFetch(page, 'POST', '/api/register/', { username: name, email: `${name}@example.com`, password: PASSWORD });
    if (res.status !== 200) throw new Error(`регистрация ${name}: ${res.status} ${JSON.stringify(res.data)}`);
    return (await apiFetch(page, 'GET', '/api/me')).data.id;
}

/** Нет горизонтальной прокрутки, заголовок не под шапкой, управление не меньше 44 px. */
async function layout(page, id) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    const found = await page.evaluate(() => {
        const nav = document.querySelector('nav');
        const title = document.querySelector('main h1');
        const controls = [...document.querySelectorAll('main button, main select, main input:not([type="checkbox"])')]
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
    await page.screenshot({ path: path.join(OUT, `teacher-${id.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
}

async function run(browser, admin, view) {
    const { width, theme } = view;
    const at = `${width}-${theme}`;
    const n = `${tag}_${width}${theme[0]}`;

    // Преподаватель регистрируется через форму.
    const teacher = await newPage(browser, view);
    await teacher.goto(BASE + '/register', { waitUntil: 'networkidle0' });
    await clickText(teacher, 'ПреподавательУправляйте заданиями и студентами');
    await clickText(teacher, 'Далее');
    await teacher.type('#username', `prof_${n}`);
    await teacher.type('input[type="email"]', `prof_${n}@example.com`);
    await teacher.type('input[type="password"]', PASSWORD);
    await teacher.click('button[type="submit"]');
    await teacher.waitForFunction(() => location.pathname === '/teacher', { timeout: 15000 });
    await has(teacher, 'Групп пока нет');
    r.ok(`${at}: после регистрации преподаватель попадает в «Мои группы»`, true);
    await layout(teacher, `${at}-groups-empty`);

    await teacher.type('main input', `ИВТ-${n}`);
    await clickText(teacher, 'Создать группу');
    await teacher.waitForFunction(() => /\/teacher\/groups\/\d+$/.test(location.pathname));
    const groupPath = await teacher.evaluate(() => location.pathname);
    await clickText(teacher, 'Создать ссылку');
    await teacher.waitForSelector('[data-testid="invite-link"]');
    const link = await teacher.$eval('[data-testid="invite-link"]', (el) => el.value);
    r.ok(`${at}: ссылка держит код во фрагменте`, /\/join#code=[A-Za-z0-9_-]{20,}$/.test(link), link);

    // Ученик открывает ссылку, не войдя.
    const student = await newPage(browser, view);
    await register(student, `stud_${n}`);
    await apiFetch(student, 'POST', '/api/logout/');
    const sent = [];
    student.on('request', (req) => sent.push(req.url()));
    await student.goto(link, { waitUntil: 'networkidle0' });
    await has(student, 'Войдите или зарегистрируйтесь');
    // Фрагмент браузер не отправляет, поэтому смотрим на адрес без него.
    const code = link.split('#code=')[1];
    const leaked = sent.filter((u) => u.split('#')[0].includes(code));
    r.ok(`${at}: код убран из адреса и не уходит в URL запросов`,
        await student.evaluate(() => location.pathname === '/join' && !location.hash) && leaked.length === 0, leaked.join(' '));
    await layout(student, `${at}-join-guest`);
    await clickText(student, 'Войти');
    await student.waitForSelector('input[name="email"]');
    await student.type('input[name="email"]', `stud_${n}@example.com`);
    await student.type('input[name="password"]', PASSWORD);
    await student.click('button[type="submit"]');
    await student.waitForFunction(() => location.pathname === '/join', { timeout: 15000 });
    await has(student, `Группа «ИВТ-${n}», преподаватель prof_${n}.`);
    r.ok(`${at}: после входа — приглашение с группой и преподавателем`, true);
    await layout(student, `${at}-join-offer`);
    await clickText(student, 'Вступить в группу');
    await has(student, 'Вы вступили в группу.');
    await layout(student, `${at}-join-done`);
    await clickText(student, 'Открыть обучение');
    await student.waitForFunction(() => location.pathname === '/games', { timeout: 10000 });

    // Новый ученик: ссылка → регистрация через форму → приглашение → вступление.
    const fresh = await newPage(browser, view);
    await fresh.goto(link, { waitUntil: 'networkidle0' });
    await clickText(fresh, 'Регистрация');
    await fresh.waitForFunction(() => location.pathname === '/register');
    await registerByForm(fresh, `new_${n}`);
    await fresh.waitForFunction(() => location.pathname === '/join', { timeout: 15000 });
    await clickText(fresh, 'Вступить в группу');
    await has(fresh, 'Вы вступили в группу.');
    r.ok(`${at}: новый ученик регистрируется по ссылке и вступает`, true);
    r.ok(`${at}: новый ученик — без ошибок страницы и CSP`, !fresh.issues.errors.length && !fresh.issues.csp.length, JSON.stringify(fresh.issues));
    await fresh.browserContext().close();

    // Обычная регистрация ученика без приглашения.
    const plain = await newPage(browser, view);
    await plain.goto(BASE + '/register', { waitUntil: 'networkidle0' });
    await registerByForm(plain, `plain_${n}`);
    await has(plain, 'Вы зарегистрированы!');
    const account = await apiFetch(plain, 'GET', '/api/account/role');
    r.ok(`${at}: обычная регистрация даёт ученика`, account.data?.role === 'student', JSON.stringify(account.data));
    await plain.browserContext().close();

    // Назначение.
    await teacher.goto(BASE + groupPath, { waitUntil: 'networkidle0' });
    await has(teacher, `stud_${n}`);
    await teacher.waitForFunction(() => document.querySelectorAll('main select option').length > 1);
    await teacher.select('main select', 'game:slope-field');
    await clickText(teacher, 'Назначить');
    await teacher.waitForSelector('[data-testid="assignment"]');
    await has(teacher, 'выполнено 0 из 2');
    r.ok(`${at}: преподаватель видит ученика и назначение`, true);
    await layout(teacher, `${at}-group`);
    const mine = (await apiFetch(student, 'GET', '/api/learning/assignments')).data;
    r.ok(`${at}: назначение появилось у ученика`, mine.length === 1 && mine[0].content_id === 'slope-field', JSON.stringify(mine).slice(0, 200));
    // Уведомление о назначении ведёт туда, где его видно.
    await student.goto(BASE + '/games', { waitUntil: 'networkidle0' });
    await student.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
    await student.click('[data-testid="notifications-button"]');
    await student.waitForSelector('[data-testid="notification-item"] a, [data-testid="notification-item"] button');
    await student.click('[data-testid="notification-item"] a, [data-testid="notification-item"] button');
    await student.waitForSelector('[data-assignment-status="active"]', { timeout: 10000 });
    r.ok(`${at}: уведомление о назначении открывает «Игры»`, true);
    await student.goto(BASE + '/games', { waitUntil: 'networkidle0' });
    await student.waitForSelector('[data-assignment-status="active"]');
    r.ok(`${at}: назначение видно на странице «Игры»`,
        await student.$eval('[data-assignment-status="active"]', (el, title) => el.textContent.includes(title), mine[0].title));

    await teacher.click('[data-testid="profile-menu-button"]');
    await has(teacher, 'Мои группы');
    r.ok(`${at}: «Мои группы» есть в меню профиля`, true);

    // Посторонние.
    const other = await newPage(browser, view);
    const otherRes = await apiFetch(other, 'POST', '/api/register/', { username: `other_${n}`, email: `other_${n}@example.com`, password: PASSWORD, role: 'teacher' });
    r.ok(`${at}: второй преподаватель зарегистрирован`, otherRes.status === 200, JSON.stringify(otherRes.data));
    await other.goto(BASE + groupPath, { waitUntil: 'networkidle0' });
    await other.waitForSelector('[data-testid="role-missing"]');
    r.ok(`${at}: чужая группа — «не найдена», без данных`, await other.evaluate((s) => !document.body.innerText.includes(s), `stud_${n}`));
    await layout(other, `${at}-foreign`).catch((e) => r.ok(`${at}: чужая группа — вёрстка`, false, String(e)));
    await student.goto(BASE + '/teacher', { waitUntil: 'networkidle0' });
    await student.waitForSelector('[data-testid="role-forbidden"]');
    r.ok(`${at}: ученику кабинет преподавателя закрыт`, true);

    // Представитель вуза.
    const uni = await newPage(browser, view);
    const uniId = await register(uni, `uni_${n}`);
    const teacherId = (await apiFetch(teacher, 'GET', '/api/me')).data.id;
    const role = await adminFetch(admin, 'PUT', `/admin/learning/accounts/${uniId}/role`, { role: 'university', organization_name: `Вуз ${n}` });
    const linked = await adminFetch(admin, 'PUT', `/admin/learning/organizations/${role.data.organization.id}/teachers`, { add: [teacherId] });
    r.ok(`${at}: superadmin назначил роль и подключил преподавателя`, role.status === 200 && linked.status === 200);
    await uni.goto(BASE + '/university', { waitUntil: 'networkidle0' });
    await uni.waitForSelector('[data-testid="organization-teacher"]');
    r.ok(`${at}: вуз видит группу своего преподавателя без списка учеников`,
        await uni.evaluate((g, s) => document.body.innerText.includes(g) && !document.body.innerText.includes(s), `ИВТ-${n}`, `stud_${n}`));
    await layout(uni, `${at}-university`);

    for (const [name, page] of [['преподаватель', teacher], ['ученик', student], ['второй', other], ['вуз', uni]]) {
        r.ok(`${at}: ${name} — без ошибок страницы и CSP`, !page.issues.errors.length && !page.issues.csp.length, JSON.stringify(page.issues));
    }
    for (const page of [teacher, student, other, uni]) await page.browserContext().close();
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    const admin = await newPage(browser, { width: 1280, height: 900, theme: 'light' });
    await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('input[type="password"]');
    await (await admin.$$('input'))[0].type(ADMIN.email);
    await admin.type('input[type="password"]', ADMIN.password);
    await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
    await sleep(1200);
    const flag = (enabled) => adminFetch(admin, 'PUT', '/admin/feature-flags/teacher_accounts', { enabled });

    // Флаг выключен (по умолчанию): роль преподавателя недоступна.
    r.ok('флаг выключен для старта', (await flag(false)).status === 200);
    for (const view of [{ width: 375, height: 740, theme: 'light' }, { width: 1280, height: 900, theme: 'dark' }]) {
        const guest = await newPage(browser, view);
        await guest.goto(BASE + '/register', { waitUntil: 'networkidle0' });
        const state = await guest.evaluate(() => [...document.querySelectorAll('button')]
            .filter((b) => b.textContent.startsWith('Преподаватель') || b.textContent.startsWith('Студент'))
            .map((b) => ({ text: b.textContent, disabled: b.disabled })));
        r.ok(`без флага ${view.width}: преподавателя выбрать нельзя`, state.length === 2 && !state[0].disabled && state[1].disabled && state[1].text.includes('пока закрыта'), JSON.stringify(state));
        await guest.screenshot({ path: path.join(OUT, `teacher-register-off-${view.width}.png`) });
        await guest.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
        await register(guest, `off_${tag}_${view.width}`);
        await guest.goto(BASE + '/teacher', { waitUntil: 'networkidle0' });
        await guest.waitForSelector('[data-testid="feature-unavailable"]');
        r.ok(`без флага ${view.width}: кабинет отвечает «раздел недоступен»`, true);
        await guest.browserContext().close();
    }

    r.ok('флаг включён', (await flag(true)).status === 200);
    for (const [width, height] of [[375, 740], [1280, 900]]) {
        for (const theme of ['light', 'dark']) await run(browser, admin, { width, height, theme });
    }
    await flag(false);
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
