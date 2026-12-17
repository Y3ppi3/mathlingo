// Сессия Android-клиента в модели его origin'ов — в Chromium, НЕ на устройстве.
//
// В APK фронтенд (dist-android) отдаётся с https://app.mathlingo.space, API —
// https://mathlingo.space (docs/ANDROID_CLIENT.md). Здесь та же пара origin'ов
// воспроизведена локально: android_origin_proxy.py (TLS, самоподписанный
// сертификат) + local_stand.py (APP_ENV=production: кука Secure,
// SameSite=strict) с CORS_ORIGINS=https://app.mathlingo.space.
//
// Это приближение: настольный Chromium, а не Android System WebView. Политика
// SameSite и CORS у них общая (один движок), но устройство это не заменяет.
//
// Запуск (из tests/e2e):
//   CORS_ORIGINS=https://app.mathlingo.space E2E_DIST=../../dist python3 local_stand.py &
//   python3 android_origin_proxy.py &
//   node android-origin.cjs
//
//  AO1  вход с app.mathlingo.space → дашборд; кука token: HttpOnly, Secure, SameSite=Strict
//  AO2  авторизованный запрос и чтение X-CSRF-Token (expose_headers)
//  AO3  изменяющий запрос: с CSRF-токеном — 200, без — 403
//  AO4  перезапуск (новый процесс браузера, тот же профиль) — сессия на месте
//  AO5  истёкшая сессия (кука пропала) → экран входа, не падение
//  AO6  выход: кука удалена, /api/me → 401
//  AO7  смена аккаунта: после выхода alice и входа bob — данных alice нет
//  AO8  токенов в localStorage нет
//  AO9  без нарушений CSP и ошибок страницы
//  AO10 отрицательная проверка: фронт с ДРУГОГО сайта (app.example.test) — сессии нет
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { USERS, sleep, reporter, presetStorage } = require('./lib.cjs');

let puppeteer;
try { puppeteer = require('puppeteer-core'); } catch { puppeteer = require('puppeteer'); }

const APP = 'https://app.mathlingo.space';
const OTHER = 'https://app.example.test';
const API = 'https://mathlingo.space';
const PROXY_PORT = process.env.PROXY_PORT || '8443';
const r = reporter('android-origin');

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']
    .filter(Boolean).find((p) => fs.existsSync(p));

function launch(userDataDir) {
    return puppeteer.launch({
        executablePath: CHROME,
        userDataDir,
        args: [
            '--no-sandbox',
            `--host-resolver-rules=MAP app.mathlingo.space 127.0.0.1:${PROXY_PORT}, MAP app.example.test 127.0.0.1:${PROXY_PORT}, MAP mathlingo.space 127.0.0.1:${PROXY_PORT}`,
            // Только для самоподписанного сертификата локального прокси.
            '--ignore-certificate-errors',
        ],
    });
}

async function newPage(browser, issues) {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) issues.csp.push(m.text()); });
    page.on('pageerror', (e) => issues.errors.push(String(e)));
    // Решение о cookie уже принято (иначе баннер закрывает кнопку входа), язык — русский.
    await presetStorage(page, { locale: 'ru', theme: 'light', consent: 'reject' });
    return page;
}

async function uiLogin(page, origin, user) {
    await page.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[name="email"]');
    await page.type('input[name="email"]', user.email);
    await page.type('input[name="password"]', user.password);
    await page.click('button[type="submit"]');
    try {
        await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
        await sleep(800);
        return true;
    } catch { return false; }
}

const apiStatus = (page, url, init = {}) => page.evaluate(async (url, init) => {
    try { const res = await fetch(url, { credentials: 'include', ...init }); return { status: res.status, csrf: res.headers.get('X-CSRF-Token') }; } catch (e) { return { status: 0, error: String(e) }; }
}, url, init);

async function tokenCookie(page) {
    const { cookies } = await page.target().createCDPSession().then((s) => s.send('Network.getAllCookies'));
    return cookies.find((c) => c.name === 'token' && c.domain.replace(/^\./, '') === 'mathlingo.space');
}

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'android-origin-'));
    const issues = { csp: [], errors: [] };
    let browser = await launch(profile);
    let page = await newPage(browser, issues);

    const logged = await uiLogin(page, APP, USERS.alice);
    const cookie = await tokenCookie(page);
    r.ok('AO1 вход с app.mathlingo.space → дашборд; кука HttpOnly, Secure, SameSite=Strict',
        logged && cookie && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict',
        `dashboard=${logged} cookie=${cookie ? JSON.stringify({ httpOnly: cookie.httpOnly, secure: cookie.secure, sameSite: cookie.sameSite, session: cookie.session }) : 'нет'}`);

    const me = await apiStatus(page, API + '/api/me');
    r.ok('AO2 /api/me с app-origin: 200 и X-CSRF-Token читается', me.status === 200 && !!me.csrf, `status=${me.status} csrf=${me.csrf ? 'есть' : 'нет'}`);

    const withToken = await apiStatus(page, API + '/api/me/level', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrf || '' }, body: JSON.stringify({ level: 'student' }),
    });
    const noToken = await apiStatus(page, API + '/api/me/level', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: 'student' }),
    });
    r.ok('AO3 изменение: с CSRF-токеном 200, без него 403', withToken.status === 200 && noToken.status === 403, `with=${withToken.status} without=${noToken.status}`);

    // Перезапуск: новый процесс браузера с тем же профилем (как приложение,
    // выгруженное системой и открытое снова).
    await browser.close();
    browser = await launch(profile);
    page = await newPage(browser, issues);
    await page.goto(APP + '/dashboard', { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    const restored = new URL(page.url()).pathname;
    const name = await page.evaluate(() => document.body.innerText.includes('alice'));
    r.ok('AO4 перезапуск: сессия восстановлена, дашборд alice', restored === '/dashboard' && name, `path=${restored} alice=${name}`);

    // Истёкшая сессия: кука пропала (истекла / отозвана) — приложение уводит на вход.
    const cdp = await page.target().createCDPSession();
    await cdp.send('Network.deleteCookies', { name: 'token', domain: 'mathlingo.space' });
    await page.goto(APP + '/profile', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => location.pathname === '/login', { timeout: 10000 }).catch(() => {});
    const expired = new URL(page.url()).pathname;
    r.ok('AO5 сессии нет → экран входа', expired === '/login', `path=${expired}`);

    // Выход и смена аккаунта.
    await uiLogin(page, APP, USERS.alice);
    await page.goto(APP + '/logout', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => location.pathname === '/login', { timeout: 15000 }).catch(() => {});
    await sleep(800);
    const afterLogout = await apiStatus(page, API + '/api/me');
    const cookieAfter = await tokenCookie(page);
    r.ok('AO6 выход: кука удалена, /api/me → 401', afterLogout.status === 401 && !cookieAfter, `status=${afterLogout.status} cookie=${cookieAfter ? 'осталась' : 'нет'}`);

    const bob = await uiLogin(page, APP, USERS.bob);
    const text = await page.evaluate(() => document.body.innerText);
    r.ok('AO7 смена аккаунта: bob на дашборде, данных alice нет', bob && text.includes('bob') && !text.includes('alice'), `bob=${bob} alice-on-page=${text.includes('alice')}`);

    const stored = await page.evaluate(() => Object.entries(localStorage).map(([k, v]) => `${k}=${v}`).join('\n'));
    r.ok('AO8 в localStorage нет токенов (JWT)', !/eyJ[\w-]+\.[\w-]+\./.test(stored), stored.split('\n').map((l) => l.split('=')[0]).join(','));

    r.ok('AO9 без нарушений CSP и ошибок страницы', issues.csp.length === 0 && issues.errors.length === 0, JSON.stringify({ csp: issues.csp.slice(0, 2), errors: issues.errors.slice(0, 2) }));

    // Отрицательная проверка: тот же фронт с чужого сайта. Origin не в
    // CORS_ORIGINS, сайт другой — сессии быть не должно.
    await browser.close();
    const otherProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'android-origin-other-'));
    browser = await launch(otherProfile);
    page = await newPage(browser, { csp: [], errors: [] });
    const otherLogged = await uiLogin(page, OTHER, USERS.alice);
    const otherMe = await apiStatus(page, API + '/api/me');
    r.ok('AO10 фронт с другого сайта (app.example.test): сессии нет', !otherLogged && otherMe.status !== 200, `dashboard=${otherLogged} me=${otherMe.status}${otherMe.error ? ' ' + otherMe.error : ''}`);
    await browser.close();
    r.finish();
})().catch((e) => { console.error(e); process.exit(1); });
