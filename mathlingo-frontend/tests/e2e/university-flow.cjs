// Кабинет вуза (ВКР-15, docs/ROLES.md): заявка на подписку, активация сотрудником,
// приглашение преподавателей, согласие ученика стать преподавателем, доступ в обоих
// кабинетах, отключение. 375×740 и 1280×900 в обеих темах. Стенд: RL_REGISTER_PER_IP=200.
const path = require('path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const PASSWORD = 'Learner-pass-123';
const tag = Date.now().toString(36);
const r = reporter('university-flow');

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

async function clickText(page, label) {
    const found = await page.evaluate((label) => {
        const el = [...document.querySelectorAll('main button, main a, main summary')].find((b) => b.textContent.trim() === label);
        if (el) el.click();
        return Boolean(el);
    }, label);
    if (!found) throw new Error(`нет кнопки «${label}»`);
}

async function register(page, name) {
    const res = await apiFetch(page, 'POST', '/api/register/', { username: name, email: `${name}@example.com`, password: PASSWORD });
    if (res.status !== 200) throw new Error(`регистрация ${name}: ${res.status} ${JSON.stringify(res.data)}`);
    await apiFetch(page, 'POST', '/api/login/', { email: `${name}@example.com`, password: PASSWORD });
    return (await apiFetch(page, 'GET', '/api/me')).data.id;
}

async function layout(page, id) {
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(200);
    const found = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        small: [...document.querySelectorAll('main button, main select, main textarea, main input:not([type="checkbox"]):not([type="radio"])')]
            .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height < 43.5)
            .map((el) => `${el.tagName}:${el.textContent.trim().slice(0, 30)}`),
    }));
    r.ok(`${id}: без горизонтальной прокрутки`, found.overflow <= 0, String(found.overflow));
    r.ok(`${id}: управление не меньше 44 px`, found.small.length === 0, found.small.join(', '));
    await page.screenshot({ path: path.join(OUT, `uni-${id}.png`), fullPage: true });
}

const adminFetch = (page, method, url, body) => page.evaluate(async (method, url, body) => {
    const me = await fetch('/admin/me', { credentials: 'include' });
    const res = await fetch(url, {
        method, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.status;
}, method, url, body);


/** Кнопки выбора на странице регистрации — не обязательно внутри main. */
async function choose(page, label) {
    await page.waitForFunction((label) => [...document.querySelectorAll('button, label')].some((b) => b.textContent.trim() === label), {}, label);
    await page.evaluate((label) => [...document.querySelectorAll('button, label')].find((b) => b.textContent.trim() === label).click(), label);
}

async function scenario(browser, admin, view) {
    const at = `${view.width}${view.theme === 'dark' ? 'd' : 'l'}`;
    const n = `${tag}_${at}`;
    const uni = await newPage(browser, view);
    const uniId = await register(uni, `dean_${n}`);
    const made = await adminFetch(admin, 'PUT', `/admin/learning/accounts/${uniId}/role`, { role: 'university', organization_name: `Вуз ${n}` });
    r.ok(`${at}: представитель вуза назначен`, made === 200, String(made));

    await go(uni, '/university');
    await uni.waitForSelector('[data-testid="subscription"]');
    const state = () => uni.$eval('[data-testid="subscription-state"]', (el) => el.textContent);
    r.ok(`${at}: без подписки приглашать нельзя`, await state() === 'Действующей подписки нет.'
        && !(await uni.$('[data-testid="teacher-email"]')));
    await uni.focus('[data-testid="seats"]');
    await uni.keyboard.down('Control');
    await uni.keyboard.press('KeyA');
    await uni.keyboard.up('Control');
    await uni.type('[data-testid="seats"]', '2');
    await clickText(uni, 'Подать заявку');
    await uni.waitForSelector('[data-testid="subscription-pending"]');
    await layout(uni, `${at}-requested`);

    // Сотрудник активирует заявку по документу — кнопкой в «Ролях и вузах».
    await go(admin, '/admin/roles');
    const row = `tr[data-subscription="Вуз ${n}"]`;
    await admin.waitForSelector(`${row}[data-status="requested"]`);
    await admin.type(`${row} input`, `Счёт ${n}`);
    await admin.evaluate((row) => [...document.querySelectorAll(`${row} button`)].find((b) => b.textContent.trim() === 'Активировать').click(), row);
    await admin.waitForSelector(`${row}[data-status="active"]`);
    r.ok(`${at}: заявка активирована из админки`, true);
    await (await admin.$(row)).screenshot({ path: path.join(OUT, `uni-${at}-admin.png`) });

    await go(uni, '/university');
    await uni.waitForSelector('[data-testid="teacher-email"]');
    const active = await state();
    const until = active.match(/до (\S+)\./)?.[1];
    r.ok(`${at}: вуз видит срок и места`, Boolean(until) && active.includes('0 из 2'), active);

    const invite = async (address) => {
        await uni.type('[data-testid="teacher-email"]', address);
        const before = await uni.$eval('body', () => document.querySelector('[data-testid="teacher-invite-link"]')?.value ?? '');
        await clickText(uni, 'Пригласить преподавателя');
        await uni.waitForFunction((before) => {
            const value = document.querySelector('[data-testid="teacher-invite-link"]')?.value;
            return value && value !== before;
        }, {}, before);
        return uni.$eval('[data-testid="teacher-invite-link"]', (el) => el.value);
    };
    const first = await invite(`lecturer_${n}@example.com`);
    const second = await invite(`student_${n}@example.com`);
    const third = await invite(`third_${n}@example.com`);

    // Ещё не зарегистрированный: ссылка переживает регистрацию.
    const lecturer = await newPage(browser, view);
    await go(lecturer, first);
    await lecturer.waitForSelector('[data-testid="teacher-invite-card"]');
    r.ok(`${at}: код убран из адреса`, !lecturer.url().includes('code='), lecturer.url());
    await lecturer.waitForSelector('[data-testid="teacher-invite-card"] a[href="/register"]');
    await lecturer.click('[data-testid="teacher-invite-card"] a[href="/register"]');
    await choose(lecturer, 'СтудентРешайте задания и отслеживайте прогресс');
    await choose(lecturer, 'Далее');
    await lecturer.waitForSelector('#username');
    await lecturer.type('#username', `lecturer_${n}`);
    await lecturer.type('#email', `lecturer_${n}@example.com`);
    await lecturer.type('#password', PASSWORD);
    await lecturer.click('button[type="submit"]');
    await lecturer.waitForSelector('[data-testid="become-teacher"]');
    r.ok(`${at}: после регистрации — снова приглашение`, new URL(lecturer.url()).pathname === '/organization-invite', lecturer.url());
    r.ok(`${at}: без согласия кнопка неактивна`, await lecturer.$$eval('main button', (b) => b.find((x) => x.textContent.trim() === 'Принять приглашение').disabled));
    await layout(lecturer, `${at}-invite`);
    await lecturer.click('[data-testid="become-teacher"]');
    await clickText(lecturer, 'Принять приглашение');
    await has(lecturer, 'Вы подключены к вузу.');
    await go(lecturer, '/teacher');
    await lecturer.waitForSelector('[data-testid="teacher-access"]');
    const access = await lecturer.$eval('[data-testid="teacher-access"]', (el) => el.textContent);
    r.ok(`${at}: преподаватель видит тот же срок`, access.includes(`Вуз ${n}`) && access.includes(until), access);
    await lecturer.type('form input[maxlength="120"]', `Группа ${n}`);
    await clickText(lecturer, 'Создать группу');
    await has(lecturer, `Группа ${n}`);
    await layout(lecturer, `${at}-teacher`);

    const late = await newPage(browser, view);
    await register(late, `third_${n}`);
    await go(late, third);
    await late.waitForSelector('[data-testid="become-teacher"]');

    const student = await newPage(browser, view);
    const other = await newPage(browser, view);
    const created = await apiFetch(other, 'POST', '/api/register/', { username: `student_${n}`, email: `student_${n}@example.com`, password: PASSWORD });
    await other.browserContext().close();
    if (created.status !== 200) throw new Error(`регистрация student_${n}: ${created.status}`);
    await go(student, second);
    await student.waitForSelector('[data-testid="teacher-invite-card"] a[href="/login"]');
    await student.click('[data-testid="teacher-invite-card"] a[href="/login"]');
    await student.waitForSelector('#login-email');
    await student.type('#login-email', `student_${n}@example.com`);
    await student.type('#login-password', PASSWORD);
    await student.click('#login-submit');
    await student.waitForSelector('[data-testid="become-teacher"]');
    r.ok(`${at}: после входа — снова приглашение`, new URL(student.url()).pathname === '/organization-invite', student.url());
    await student.click('[data-testid="become-teacher"]');
    await clickText(student, 'Принять приглашение');
    await has(student, 'Вы подключены к вузу.');

    // Мест два: третий открыл приглашение, пока место было, а принимает позже.
    await late.click('[data-testid="become-teacher"]');
    await clickText(late, 'Принять приглашение');
    await late.waitForSelector('[data-testid="teacher-invite-blocked"]');
    r.ok(`${at}: занятое место объяснено, а не общая ошибка`, (await late.$eval('[data-testid="teacher-invite-blocked"]', (el) => el.textContent)).includes('свободных мест'));

    await go(uni, '/university');
    await uni.waitForSelector('[data-testid="connected-teacher"]');
    r.ok(`${at}: вуз видит обоих и группу преподавателя`,
        await uni.$$eval('[data-testid="connected-teacher"]', (x) => x.length) === 2
        && (await state()).includes('2 из 2')
        && await uni.evaluate((n) => document.body.innerText.includes(`Группа ${n}`), n));
    await layout(uni, `${at}-cabinet`);

    const disconnect = (label) => uni.evaluate((name, label) => {
        const row = [...document.querySelectorAll('[data-testid="connected-teacher"]')].find((x) => x.innerText.includes(name));
        [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === label).click();
    }, `lecturer_${n}`, label);
    await disconnect('Отключить');
    await disconnect('Точно отключить?');
    await uni.waitForFunction(() => document.querySelectorAll('[data-testid="connected-teacher"]').length === 1);
    await uni.waitForFunction((n) => !document.body.innerText.includes(`Группа ${n}`), {}, n);
    await go(lecturer, '/teacher');
    await has(lecturer, `Группа ${n}`);
    r.ok(`${at}: отключённый теряет доступ вуза, но не группы`, !(await lecturer.$('[data-testid="teacher-access"]')));

    for (const [who, page] of [['вуз', uni], ['преподаватель', lecturer], ['новый преподаватель', student], ['третий', late]]) {
        r.ok(`${at}: ${who} без ошибок страницы и CSP`, !page.issues.errors.length && !page.issues.csp.length, JSON.stringify(page.issues));
        await page.browserContext().close();
    }
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    let admin;
    try {
        admin = await newPage(browser, { width: 1280, height: 900, theme: 'light' });
        await go(admin, '/admin/login');
        await admin.waitForSelector('input[type="password"]');
        await (await admin.$$('input'))[0].type(ADMIN.email);
        await admin.type('input[type="password"]', ADMIN.password);
        await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
        await sleep(1200);
        r.ok('раздел преподавателя включён', await adminFetch(admin, 'PUT', '/admin/feature-flags/teacher_accounts', { enabled: true }) === 200);
        for (const view of [{ width: 375, height: 740, theme: 'light' }, { width: 375, height: 740, theme: 'dark' },
            { width: 1280, height: 900, theme: 'light' }, { width: 1280, height: 900, theme: 'dark' }]) {
            await scenario(browser, admin, view);
        }
    } catch (e) {
        r.ok('сценарий дошёл до конца', false, String(e.stack || e));
    } finally {
        if (admin) await adminFetch(admin, 'PUT', '/admin/feature-flags/teacher_accounts', { enabled: false }).catch(() => {});
        await browser.close();
        r.finish();
    }
})();
