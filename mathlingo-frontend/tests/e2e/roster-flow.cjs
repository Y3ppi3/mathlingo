// Список группы (ВКР-13, docs/ROLES.md): загрузка, личные приглашения, согласие
// существующего аккаунта, повторная загрузка и файл в windows-1251. 375×740 и
// 1280×900 в обеих темах. Стенд: RL_REGISTER_PER_IP=200; с почтой — ещё
// SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_SECURITY=none SMTP_FROM=… FRONTEND_BASE_URL=…
// и NODE-переменная MAIL=1. Без MAIL проверяется выдача личных ссылок.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');
const { smtpSink, letterText, inbox } = require('./smtp-sink.cjs');

const MAIL = process.env.MAIL === '1';
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const PASSWORD = 'Learner-pass-123';
const tag = Date.now().toString(36);
const r = reporter(MAIL ? 'roster-flow' : 'roster-flow-nomail');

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
    await page.screenshot({ path: path.join(OUT, `ros-${id}.png`), fullPage: true });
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

const statuses = (page) => page.$$eval('[data-testid="roster-row"]', (rows) => rows.map((row) => row.dataset.status).sort().join());
const linkTo = (address) => {
    const letter = [...inbox].reverse().find((m) => m.to === address);
    return letter && letterText(letter.raw).match(/(\S+\/join#code=\S+)/)[1];
};

async function scenario(browser, admin, view) {
    const at = `${MAIL ? '' : 'nomail-'}${view.width}${view.theme === 'dark' ? 'd' : 'l'}`;
    const n = `${tag}_${at.replace('-', '')}`;
    const teacher = await newPage(browser, view);
    const teacherId = await register(teacher, `prof_${n}`);
    r.ok(`${at}: преподаватель назначен`, await adminFetch(admin, 'PUT', `/admin/learning/accounts/${teacherId}/role`, { role: 'teacher' }) === 200);
    const known = await newPage(browser, view);
    await register(known, `known_${n}`);

    await go(teacher, '/teacher');
    await teacher.type('form input[maxlength="120"]', `Поток ${n}`);
    await clickText(teacher, 'Добавить список студентов сразу');
    await teacher.type('[data-testid="roster-text"]', `Знакомый Студент; known_${n}@example.com\nnew_${n}@example.com\nnew_${n}@example.com\nбез адреса`);
    await layout(teacher, `${at}-new-group`);
    await clickText(teacher, 'Создать группу');
    await teacher.waitForSelector('[data-testid="import-report"]');
    const report = await teacher.$eval('[data-testid="import-report"]', (el) => el.innerText);
    r.ok(`${at}: дубликат и строка без адреса названы по номерам`,
        report.includes('Добавлено: 2') && report.includes('Строка 3: повтор адреса') && report.includes('Строка 4: нет адреса почты'), report);
    r.ok(`${at}: личные ссылки предлагаются только без почты`, Boolean(await teacher.$('[data-testid="download-links"]')) === !MAIL);
    await clickText(teacher, `Открыть группу «Поток ${n}»`);
    await teacher.waitForSelector('[data-testid="roster-row"]');
    // Письма уходят в фоне: статусы обновляются по кнопке.
    for (let i = 0; i < 10 && (await statuses(teacher)).includes('pending'); i += 1) {
        await sleep(400);
        await clickText(teacher, 'Обновить статусы');
        await settle(teacher);
    }
    r.ok(`${at}: статусы до вступления одинаковы, есть аккаунт или нет`,
        await statuses(teacher) === (MAIL ? 'invited,invited' : 'not_sent,not_sent'), await statuses(teacher));
    await layout(teacher, `${at}-group`);

    // Существующий аккаунт вступает сам — из карточки на дашборде.
    await go(known, '/dashboard');
    await known.waitForSelector('[data-testid="invitation"]');
    await layout(known, `${at}-invitation`);
    await clickText(known, 'Вступить в группу');
    await has(known, `Вы вступили в группу «Поток ${n}».`);
    r.ok(`${at}: ученик с аккаунтом вступил по приглашению в приложении`, true);

    // Новичок: по ссылке из письма или по личной ссылке преподавателя.
    let link;
    if (MAIL) {
        link = linkTo(`new_${n}@example.com`);
        r.ok(`${at}: каждому пришло своё письмо`, Boolean(link) && link !== linkTo(`known_${n}@example.com`));
    } else {
        await teacher.evaluate(() => {
            const row = [...document.querySelectorAll('[data-testid="roster-row"]')].find((x) => x.innerText.includes('new_'));
            [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Личная ссылка').click();
        });
        await teacher.waitForSelector('[data-testid="personal-link"]');
        link = await teacher.$eval('[data-testid="personal-link"]', (el) => el.value);
    }
    const newcomer = await newPage(browser, view);
    await register(newcomer, `new_${n}`);
    await go(newcomer, link);
    await has(newcomer, 'Вступить в группу');
    await clickText(newcomer, 'Вступить в группу');
    await has(newcomer, 'Вы вступили в группу');

    await clickText(teacher, 'Обновить статусы');
    await has(teacher, 'Присоединились: 2 из 2');
    r.ok(`${at}: преподаватель видит, кто присоединился`, await statuses(teacher) === 'joined,joined', await statuses(teacher));

    // Повторная загрузка и файл из Excel (windows-1251).
    const before = inbox.length;
    const file = path.join(os.tmpdir(), `roster-${n}.csv`);
    const cp1251 = (s) => Buffer.from([...s].map((c) => {
        const code = c.codePointAt(0);
        return code >= 0x410 && code <= 0x44f ? code - 0x350 : code;
    }));
    fs.writeFileSync(file, cp1251(`ФИО;Почта\r\nПетров Пётр;new_${n}@example.com\r\nСидорова Анна;anna_${n}@example.com\r\n`.replace('ё', 'е')));
    await (await teacher.$('[data-testid="roster-file"]')).uploadFile(file);
    await teacher.waitForFunction(() => document.querySelector('[data-testid="roster-text"]').value.includes('Сидорова Анна'));
    r.ok(`${at}: файл в windows-1251 прочитан`, true);
    await clickText(teacher, 'Загрузить список');
    await has(teacher, 'Добавлено: 1. Уже были в списке: 1.');
    await teacher.waitForFunction(() => document.querySelectorAll('[data-testid="roster-row"]').length === 3);
    if (MAIL) {
        await sleep(500);
        r.ok(`${at}: письмо получил только новый адрес`, inbox.length === before + 1 && inbox[inbox.length - 1].to === `anna_${n}@example.com`,
            inbox.slice(before).map((m) => m.to).join());
    }
    fs.unlinkSync(file);
    await layout(teacher, `${at}-group-joined`);
    for (const [who, page] of [['преподаватель', teacher], ['ученик', known], ['новичок', newcomer]]) {
        r.ok(`${at}: ${who} без ошибок страницы и CSP`, !page.issues.errors.length && !page.issues.csp.length, JSON.stringify(page.issues));
        await page.browserContext().close();
    }
}

(async () => {
    const sink = MAIL ? await smtpSink() : null;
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
        sink?.close();
        r.finish();
    }
})();
