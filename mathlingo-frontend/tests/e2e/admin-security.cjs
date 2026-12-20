// Безопасность входа сотрудника (docs/ADMIN_MFA.md) в браузере: cookie-сессия с
// CSRF, окно «Подтвердите вход» с повтором действия, включение TOTP, вход в два
// шага (код восстановления и код приложения), выключение MFA.
//
//   ADMIN_REAUTH_SECONDS=3 AI_SECRETS_KEYS=v1:<base64 32 байта> python local_stand.py
//   node tests/e2e/admin-security.cjs
//
// Код TOTP считается здесь же по секрету, показанному на странице (RFC 6238).
const crypto = require('node:crypto');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, reporter } = require('./lib.cjs');

const r = reporter('admin-security');
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `security-${name}.png`), fullPage: true });
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));

function base32(s) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const ch of s.replace(/[\s=]/g, '').toUpperCase()) bits += A.indexOf(ch).toString(2).padStart(5, '0');
    const out = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
    return Buffer.from(out);
}
function totp(secret, step = Math.floor(Date.now() / 30000)) {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(step));
    const h = crypto.createHmac('sha1', base32(secret)).update(msg).digest();
    const o = h[h.length - 1] & 15;
    return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
async function nextStep() {  // код того же шага повторно не принимается
    const ms = 30000 - (Date.now() % 30000) + 300;
    await sleep(ms);
}
async function clickText(page, label) {
    const h = await page.waitForFunction((label) => [...document.querySelectorAll('button, a')]
        .find((b) => b.textContent.trim() === label && !b.disabled), { timeout: 10000 }, label);
    await h.asElement().click();
}
async function typeInto(page, selector, value) {
    await page.waitForSelector(selector);
    await page.click(selector);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await page.type(selector, value);
}

(async () => {
    const browser = await launch();
    const page = await browser.newPage();
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    const issues = watch(page);
    const mfaFailures = [];
    page.on('response', (res) => {
        if (/\/admin\//.test(res.url()) && res.status() === 403) mfaFailures.push(`${res.request().method()} ${new URL(res.url()).pathname}`);
    });
    try {
        await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle0' });
        await typeInto(page, '#admin-email', ADMIN.email);
        await typeInto(page, '#admin-password', ADMIN.password);
        await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
        await sleep(800);
        r.ok('S1 вход паролем без MFA', !page.url().includes('/admin/login'), page.url());

        await page.goto(BASE + '/admin/security', { waitUntil: 'networkidle0' });
        await page.waitForSelector('[data-testid="security-panel"]');
        r.ok('S2 страница «Безопасность входа»: MFA выключена', /Выключена/.test(await text(page)));
        await shot(page, 'off');

        await sleep(3500);  // ADMIN_REAUTH_SECONDS=3 — вход «устарел»
        await clickText(page, 'Начать настройку');
        await page.waitForSelector('[data-testid="reauth-dialog"]', { timeout: 8000 });
        r.ok('S3 чувствительное действие → окно «Подтвердите вход»', true);
        await shot(page, 'reauth');
        await typeInto(page, '[data-testid="reauth-dialog"] input[type="password"]', 'wrong-password-1');
        await clickText(page, 'Подтвердить');
        await page.waitForFunction(() => /Неверный пароль или код/.test(document.body.innerText), { timeout: 8000 });
        r.ok('S4 неверный пароль — понятная ошибка, окно остаётся', !!(await page.$('[data-testid="reauth-dialog"]')));
        await typeInto(page, '[data-testid="reauth-dialog"] input[type="password"]', ADMIN.password);
        await clickText(page, 'Подтвердить');
        await page.waitForSelector('[data-testid="mfa-secret"]', { timeout: 10000 });
        r.ok('S5 после подтверждения действие повторено (cookie обновлена, CSRF перевыпущен)', !(await page.$('[data-testid="reauth-dialog"]')));
        const secret = (await page.$eval('[data-testid="mfa-secret"]', (e) => e.textContent)).replace(/\s/g, '');
        const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
        r.ok('S6 секрет TOTP не попадает в localStorage/sessionStorage', secret.length >= 32 && !stored.includes(secret));
        await shot(page, 'setup');

        await typeInto(page, '[data-testid="mfa-setup"] input', totp(secret));
        await clickText(page, 'Подтвердить');
        await page.waitForSelector('[data-testid="recovery-codes"] li', { timeout: 10000 });
        const codes = await page.$$eval('[data-testid="recovery-codes"] li', (els) => els.map((e) => e.textContent.trim()));
        r.ok('S7 MFA включена, показаны 10 кодов восстановления', codes.length === 10, codes.length);
        await shot(page, 'codes');
        await clickText(page, 'Я сохранил коды');
        await page.waitForFunction(() => /Включена/.test(document.body.innerText) && /Осталось кодов восстановления: 10/.test(document.body.innerText), { timeout: 8000 });
        r.ok('S8 статус «Включена», осталось 10 кодов', true);

        // Повторный вход: пароль → второй шаг → код восстановления.
        const csrfLogout = await page.evaluate(async () => {
            const me = await fetch('/admin/me', { credentials: 'include' });
            const res = await fetch('/admin/logout', { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' } });
            return res.status;
        });
        r.ok('S9 выход (CSRF-токен новой сессии принят)', csrfLogout === 200, csrfLogout);
        const login = async () => {
            await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle0' });
            await typeInto(page, '#admin-email', ADMIN.email);
            await typeInto(page, '#admin-password', ADMIN.password);
            await page.keyboard.press('Enter');
            await page.waitForSelector('[data-testid="admin-mfa-step"]', { timeout: 10000 });
        };
        await login();
        r.ok('S10 пароль верен → второй шаг, сессии ещё нет', page.url().includes('/admin/login'));
        await shot(page, 'login-step2');
        await clickText(page, 'Нет доступа к приложению? Войти с кодом восстановления');
        await typeInto(page, '#admin-mfa-code', codes[0]);
        await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
        await sleep(800);
        r.ok('S11 вход кодом восстановления', !page.url().includes('/admin/login'), page.url());

        await page.evaluate(async () => {
            const me = await fetch('/admin/me', { credentials: 'include' });
            await fetch('/admin/logout', { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' } });
        });
        await login();
        await clickText(page, 'Нет доступа к приложению? Войти с кодом восстановления');
        await typeInto(page, '#admin-mfa-code', codes[0]);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => /Неверный или уже использованный код/.test(document.body.innerText), { timeout: 8000 });
        r.ok('S12 использованный код восстановления не принимается', page.url().includes('/admin/login'));
        await clickText(page, 'Ввести код из приложения');
        await nextStep();
        await typeInto(page, '#admin-mfa-code', totp(secret));
        await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
        await sleep(800);
        r.ok('S13 вход кодом из приложения', !page.url().includes('/admin/login'), page.url());

        // Выключение: пароль + код; после него сессия обновлена и интерфейс работает.
        await page.goto(BASE + '/admin/security', { waitUntil: 'networkidle0' });
        await page.waitForFunction(() => /Осталось кодов восстановления: 9/.test(document.body.innerText), { timeout: 8000 });
        r.ok('S14 после входа кодом восстановления осталось 9 кодов', true);
        await clickText(page, 'Выключить MFA');
        await typeInto(page, 'form input[type="password"]', ADMIN.password);
        await nextStep();
        await typeInto(page, 'form input[autocomplete="one-time-code"]', totp(secret));
        await clickText(page, 'Выключить');
        await page.waitForFunction(() => /Готово/.test(document.body.innerText) && /Выключена/.test(document.body.innerText), { timeout: 10000 });
        r.ok('S15 MFA выключена', true);
        await page.goto(BASE + '/admin/ai', { waitUntil: 'networkidle0' });
        r.ok('S16 админка работает после смены сессии', !page.url().includes('/admin/login'), page.url());

        r.ok('X без ошибок JS и нарушений CSP', issues.errors.length === 0 && issues.csp.length === 0, [...issues.errors, ...issues.csp].slice(0, 2).join(' | '));
        r.note('X 403 по пути (ожидаемо: reauth_required и протухший CSRF перед повтором)', mfaFailures.join(', ') || 'нет');
    } catch (e) {
        r.ok('исключение в прогоне', false, String(e && e.stack || e).slice(0, 400));
        await shot(page, 'error').catch(() => {});
    } finally {
        await browser.close();
        r.finish();
    }
})();
