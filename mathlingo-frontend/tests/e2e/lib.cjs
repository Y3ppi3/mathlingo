// Общие помощники браузерных проверок (README.md в этом каталоге).
// puppeteer-core НЕ входит в зависимости проекта: ставится на время прогона
//   npm i --no-save puppeteer-core
// и использует установленный Chrome/Chromium (CHROME_PATH).
const fs = require('node:fs');
const path = require('node:path');

let puppeteer;
try {
    puppeteer = require('puppeteer-core');
} catch {
    console.error('Нужен puppeteer-core: npm i --no-save puppeteer-core');
    process.exit(2);
}

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8765').replace(/\/$/, '');
// Только локальный стенд: проверки создают сессии и меняют настройки аккаунтов.
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
    console.error(`BASE_URL должен указывать на локальный стенд, а не на ${BASE}`);
    process.exit(2);
}
const OUT = process.env.OUT_DIR || path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });

const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].filter(Boolean);

const USERS = {
    alice: { email: 'alice@example.com', password: 'Alice-pass-123', avatar: '/avatars/5.png' },
    bob: { email: 'bob@example.com', password: 'Bob-pass-1234', avatar: null },
    carol: { email: 'carol@example.com', password: 'Carol-pass-123', avatar: '/avatars/12.png' },
};

const LOCALES = ['ru', 'en', 'de', 'zh-Hans'];
const WIDTHS = [375, 768, 1440];
const THEMES = ['light', 'dark'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
    const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
    if (!executablePath) {
        console.error('Не найден Chrome/Chromium — укажи CHROME_PATH');
        process.exit(2);
    }
    return puppeteer.launch({
        executablePath,
        args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows'],
    });
}

/** Собирает нарушения CSP и необработанные ошибки страницы. */
function watch(page) {
    const issues = { csp: [], errors: [], googleFonts: [] };
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) issues.csp.push(m.text()); });
    page.on('pageerror', (e) => issues.errors.push(String(e)));
    page.on('request', (r) => { if (/fonts\.(googleapis|gstatic)\.com/.test(r.url())) issues.googleFonts.push(r.url()); });
    return issues;
}

/** Настройки устройства до загрузки страницы (язык, тема, решение о cookie). */
// appearance — объект оформления (src/appearance/registry.ts) или переменная
// окружения E2E_APPEARANCE='{"style":"glass"}': любой сценарий под любым стилем.
async function presetStorage(page, { locale, theme, consent = 'reject', appearance } = {}) {
    if (!appearance && process.env.E2E_APPEARANCE) appearance = JSON.parse(process.env.E2E_APPEARANCE);
    if (appearance && theme && !appearance.scheme) appearance = { ...appearance, scheme: theme };
    await page.evaluateOnNewDocument((locale, theme, consent, appearance) => {
        if (location.origin === 'null') return; // about:blank
        if (sessionStorage.getItem('__e2e_preset')) return;
        sessionStorage.setItem('__e2e_preset', '1');
        if (locale) localStorage.setItem('mathlingo.locale', locale);
        // Новый ключ темы: .dark = тёмная (src/appearance/storage.ts; без mathlingo.appearance читается как явная схема).
        if (theme) localStorage.setItem('mathlingo.theme', theme);
        if (theme && !appearance) {
            // Тема задаётся прежним ключом — убрать новые, иначе выиграет оформление,
            // оставшееся от прошлой страницы этого же профиля браузера.
            ['mathlingo.appearance', 'mathlingo.appearance.guest', 'mathlingo.appearance.owner'].forEach((k) => localStorage.removeItem(k));
        }
        if (appearance) {
            localStorage.setItem('mathlingo.appearance', JSON.stringify(appearance));
            localStorage.setItem('mathlingo.appearance.guest', JSON.stringify(appearance));
        }
        if (consent) {
            localStorage.setItem('mathlingo.cookieConsent', JSON.stringify({
                version: 1, decidedAt: '2026-01-01', categories: { externalFonts: consent === 'accept' },
            }));
        }
    }, locale ?? null, theme ?? null, consent ?? null, appearance ?? null);
}

async function login(page, user) {
    // Уже на /login — без перезагрузки: так выбор языка в футере перед входом
    // остаётся явным выбором (как у настоящего пользователя).
    const onLogin = page.url().startsWith(BASE + '/login');
    if (!onLogin) await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[name="email"]');
    await page.type('input[name="email"]', user.email);
    await page.type('input[name="password"]', user.password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 });
    await sleep(600);
}

/** Запрос к API из страницы с CSRF-токеном текущей сессии (как axios). */
function apiFetch(page, method, url, body) {
    return page.evaluate(async (method, url, body) => {
        const me = await fetch('/api/me', { credentials: 'include' });
        const token = me.headers.get('X-CSRF-Token');
        const r = await fetch(url, {
            method, credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token || '' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        let data = null;
        try { data = await r.json(); } catch { /* пусто */ }
        return { status: r.status, data };
    }, method, url, body);
}

/** Простой учёт проверок: PASS/FAIL построчно и итог; код выхода 1 при FAIL. */
function reporter(name) {
    const results = [];
    return {
        ok(id, cond, info = '') { results.push({ id, pass: !!cond, info }); },
        note(id, info) { results.push({ id, pass: null, info }); },
        finish() {
            for (const r of results) {
                const tag = r.pass === null ? 'NOTE' : r.pass ? 'PASS' : 'FAIL';
                console.log(`${tag} ${r.id}${r.pass === false || r.pass === null ? ' — ' + r.info : ''}`);
            }
            const checks = results.filter((r) => r.pass !== null);
            const passed = checks.filter((r) => r.pass).length;
            console.log(`\n${name}: ${passed}/${checks.length} passed`);
            fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(results, null, 2));
            if (passed !== checks.length) process.exitCode = 1;
        },
    };
}

module.exports = { BASE, OUT, USERS, LOCALES, WIDTHS, THEMES, sleep, launch, watch, presetStorage, login, apiFetch, reporter };
