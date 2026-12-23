// Оформление (docs/APPEARANCE.md): 12 сочетаний схема × стиль, отсутствие
// вспышки до React, живая смена схемы ОС, уменьшение движения и прозрачности,
// игровые экраны без стекла, переключатели в меню/шапке, изоляция аккаунтов
// (A тёмная+glass → выход → гость → B), сохранение в аккаунте между «устройствами»
// и настройки сотрудника в админке.
//   OUT_DIR=... node appearance.cjs   (стенд: local_stand.py)
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, reporter } = require('./lib.cjs');

const r = reporter('appearance');
const SHOTS = path.join(OUT, 'appearance');
fs.mkdirSync(SHOTS, { recursive: true });
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const STYLES = ['classic', 'glass', 'soft', 'minimal'];
const SCHEMES = ['light', 'dark', 'system'];

const htmlState = (page) => page.evaluate(() => {
    const h = document.documentElement;
    return { dark: h.classList.contains('dark'), style: h.getAttribute('data-style'), accent: h.getAttribute('data-accent'),
        motion: h.classList.contains('ml-reduce-motion'), transp: h.classList.contains('ml-reduce-transparency'), game: h.hasAttribute('data-game') };
});
const cardStyle = (page, sel = '.card-soft') => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { backdrop: cs.backdropFilter || cs.webkitBackdropFilter || 'none', shadow: cs.boxShadow, bg: cs.backgroundColor, transition: cs.transitionDuration, border: cs.borderTopWidth };
}, sel);

async function newPage(browser, opts = {}) {
    const ctx = await browser.createBrowserContext();   // отдельное «устройство»: своё хранилище и cookie
    const page = await ctx.newPage();
    await page.setViewport({ width: 1280, height: 860 });
    await presetStorage(page, { locale: 'ru', ...opts });
    return { ctx, page };
}

// Очистка: DELETE возвращает «не выбиралось» (NULL) — иначе следующие сценарии
// с presetStorage({ theme }) увидят настройки аккаунта вместо темы устройства.
async function clearAccount(page, scope = 'api') {
    await page.evaluate(async (scope) => {
        const me = await fetch(scope === 'admin' ? '/admin/me' : '/api/me', { credentials: 'include' });
        await fetch(`/${scope === 'admin' ? 'admin' : 'api'}/me/appearance`, { method: 'DELETE', credentials: 'include', headers: { 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' } });
    }, scope);
}

async function apiAppearance(page) {
    return page.evaluate(async () => (await (await fetch('/api/me', { credentials: 'include' })).json()).appearance);
}

async function logout(page) {
    await page.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => location.pathname === '/login', { timeout: 10000 });
    await sleep(500);
}

(async () => {
    const browser = await launch();
    try {
        // ── A1. 12 сочетаний: атрибуты, вид карточки, без ошибок ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            const issues = watch(page);
            await login(page, USERS.alice);
            const seen = {};
            for (const scheme of SCHEMES) {
                for (const style of STYLES) {
                    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme === 'system' ? 'dark' : 'light' }]);
                    await page.evaluate((a) => localStorage.setItem('mathlingo.appearance', JSON.stringify(a)),
                        { scheme, style, accent: 'indigo', motion: 'system', transparency: 'system' });
                    // Аккаунт важнее устройства — кладём то же и в аккаунт.
                    await page.evaluate(async (a) => {
                        const me = await fetch('/api/me', { credentials: 'include' });
                        await fetch('/api/me/appearance', { method: 'PUT', credentials: 'include',
                            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' }, body: JSON.stringify(a) });
                    }, { scheme, style, accent: 'indigo', motion: 'system', transparency: 'system' });
                    await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
                    await sleep(400);
                    const s = await htmlState(page);
                    const wantDark = scheme === 'dark' || scheme === 'system';
                    const okAttr = s.dark === wantDark && s.style === (style === 'classic' ? null : style);
                    const c = await cardStyle(page);
                    seen[`${scheme}/${style}`] = c;
                    let okLook = !!c;
                    if (style === 'glass') okLook = okLook && c.backdrop !== 'none';
                    if (style === 'minimal') okLook = okLook && c.shadow === 'none' && c.border === '1px';
                    if (style !== 'glass') okLook = okLook && c.backdrop === 'none';
                    r.ok(`A1 ${scheme}/${style}: атрибуты и вид`, okAttr && okLook, JSON.stringify({ s, c }));
                    await page.screenshot({ path: path.join(SHOTS, `combo-${scheme}-${style}.png`) });
                }
            }
            const shadows = new Set(STYLES.map((st) => seen[`light/${st}`]?.shadow + '|' + seen[`light/${st}`]?.backdrop));
            r.ok('A1 четыре стиля дают разный вид карточек', shadows.size === 4, [...shadows].join(' ; '));
            r.ok('A1 без ошибок JS и CSP', issues.errors.length === 0 && issues.csp.length === 0, [...issues.errors, ...issues.csp].slice(0, 2).join(' | '));
            await clearAccount(page);
            await ctx.close();
        }

        // ── A2. Нет вспышки: состояние <html> на DOMContentLoaded = итоговое ──
        {
            const appearance = { scheme: 'dark', style: 'glass', accent: 'teal', motion: 'reduced', transparency: 'system' };
            const { ctx, page } = await newPage(browser, { appearance });
            await page.evaluateOnNewDocument(() => {
                document.addEventListener('DOMContentLoaded', () => {
                    const h = document.documentElement;
                    window.__early = { dark: h.classList.contains('dark'), style: h.getAttribute('data-style'), accent: h.getAttribute('data-accent'), motion: h.classList.contains('ml-reduce-motion'), root: document.getElementById('root')?.childElementCount ?? -1 };
                });
            });
            for (const p of ['/', '/login', '/admin/login']) {
                await page.goto(BASE + p, { waitUntil: 'networkidle0' });
                const early = await page.evaluate(() => window.__early);
                const late = await htmlState(page);
                const same = early && early.dark === late.dark && early.style === late.style && early.accent === late.accent && early.motion === late.motion;
                r.ok(`A2 ${p}: оформление применено до React (без вспышки)`, same && early.dark && early.style === 'glass' && early.root === 0, JSON.stringify({ early, late }));
                const paint = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, Math.round(e.startTime)])));
                r.note(`A2 ${p}: отрисовка`, JSON.stringify(paint));
            }
            await ctx.close();
        }

        // ── A3. «Как в системе» следит за ОС без перезагрузки ──
        {
            const { ctx, page } = await newPage(browser, { appearance: { scheme: 'system' } });
            await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
            await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
            const a = (await htmlState(page)).dark;
            await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
            await sleep(300);
            const b = (await htmlState(page)).dark;
            await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
            await sleep(300);
            const c = (await htmlState(page)).dark;
            r.ok('A3 смена темы ОС на лету: светлая → тёмная → светлая', a === false && b === true && c === false, `${a} ${b} ${c}`);
            await ctx.close();
        }

        // ── A4. Уменьшение движения и прозрачности ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await login(page, USERS.carol);
            await page.goto(BASE + '/profile/settings#appearance', { waitUntil: 'networkidle0' });
            await page.waitForSelector('[data-testid="appearance-settings"]');
            await page.click('[data-style-option="glass"]');
            await sleep(200);
            const before = await cardStyle(page, '.card-interactive, .card-soft');
            await page.click('[data-testid="appearance-reduce-motion"]');
            await page.click('[data-testid="appearance-reduce-transparency"]');
            await sleep(300);
            const after = await cardStyle(page, '.card-interactive, .card-soft');
            const st = await htmlState(page);
            r.ok('A4 уменьшение движения: переходы отключены', st.motion && parseFloat(after.transition) < 0.001, `${before.transition} → ${after.transition}`);
            r.ok('A4 уменьшение прозрачности: стекло становится сплошным', st.transp && before.backdrop !== 'none' && after.backdrop === 'none' && /rgb\(255, 255, 255\)$|^rgb\(255, 255, 255\)/.test(after.bg), JSON.stringify({ before, after }));
            await page.screenshot({ path: path.join(SHOTS, 'settings-light.png'), fullPage: false });
            // Системная настройка без выбора в профиле тоже работает.
            await page.click('[data-testid="appearance-reduce-transparency"]');
            await page.emulateMediaFeatures([{ name: 'prefers-reduced-transparency', value: 'reduce' }]);
            await sleep(200);
            const sys = await cardStyle(page);
            r.ok('A4 prefers-reduced-transparency ОС — стекло сплошное', sys.backdrop === 'none', JSON.stringify(sys));
            await page.click('[data-testid="appearance-reset"]');
            await sleep(300);
            r.ok('A4 сброс: Classic и «как в системе»', JSON.stringify(await apiAppearance(page)) === JSON.stringify({ scheme: 'system', style: 'classic', accent: 'indigo', motion: 'system', transparency: 'system' }));
            await page.emulateMediaFeatures([]);

            // DerivFall: падение — игровая механика; «уменьшить движение» из профиля его не схлопывает.
            await page.evaluate(async () => {   // профиль: motion reduced (ОС — без настройки)
                const me = await fetch('/api/me', { credentials: 'include' });
                await fetch('/api/me/appearance', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' }, body: JSON.stringify({ motion: 'reduced' }) });
            });
            await page.goto(BASE + '/games/deriv-fall', { waitUntil: 'networkidle0' });
            const startBtn = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => /Начать игру/.test(b.textContent)));
            let fall = null;
            if (startBtn && startBtn.asElement()) {
                await startBtn.asElement().click();
                await page.waitForSelector('.derivfall-card', { timeout: 15000 }).catch(() => {});
                fall = await page.evaluate(() => { const c = document.querySelector('.derivfall-card'); if (!c) return null; const cs = getComputedStyle(c); return { dur: cs.animationDuration, os: matchMedia('(prefers-reduced-motion: reduce)').matches, cls: document.documentElement.classList.contains('ml-reduce-motion') }; });
            }
            r.ok('A4 DerivFall при «уменьшить движение» в профиле: падение длится реальное время', fall && fall.cls && !fall.os && parseFloat(fall.dur) >= 1, JSON.stringify(fall));
            await clearAccount(page);
            await ctx.close();
        }

        // ── A5. Игровой экран под Liquid Glass: без размытия ──
        {
            const { ctx, page } = await newPage(browser, { appearance: { scheme: 'light', style: 'glass' } });
            await login(page, USERS.carol);
            const games = await page.evaluate(async () => (await (await fetch('/api/games/catalog', { credentials: 'include' })).json()).entries.map((g) => g.id));
            let bad = [];
            for (const id of games.slice(0, 6)) {
                await page.goto(BASE + `/games/${id}`, { waitUntil: 'networkidle0' });
                await sleep(800);
                const st = await htmlState(page);
                const blurred = await page.evaluate(() => [...document.querySelectorAll('.card-soft, .card-interactive')].filter((e) => (getComputedStyle(e).backdropFilter || 'none') !== 'none').length);
                if (!st.game || blurred) bad.push(`${id}: game=${st.game} blurred=${blurred}`);
            }
            r.ok(`A5 игры (${Math.min(6, games.length)}): data-game и никакого размытия на карточках`, bad.length === 0, bad.join('; '));
            await page.goto(BASE + '/games', { waitUntil: 'networkidle0' });
            r.ok('A5 каталог игр — не игровой экран (стиль действует)', !(await htmlState(page)).game);
            await clearAccount(page);   // вход с гостевым выбором перенёс его в аккаунт
            await ctx.close();
        }

        // ── A6. Переключатель в меню профиля: понятный, с фокусом с клавиатуры ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await login(page, USERS.bob);
            await page.click('[data-testid="profile-menu-button"]');
            await page.waitForSelector('[data-testid="scheme-switch"]');
            const pressed = await page.$$eval('[data-testid="scheme-switch"] button', (bs) => bs.map((b) => `${b.dataset.scheme}:${b.getAttribute('aria-pressed')}:${b.title}`));
            const acc = await apiAppearance(page);
            const want = acc ? acc.scheme : 'light';   // без настроек аккаунта — гостевая светлая
            r.ok('A6 меню: три варианта, отмечен ровно текущий', pressed.length === 3 && pressed.filter((x) => x.includes(':true:')).length === 1 && pressed.some((x) => x.startsWith(`${want}:true`)), pressed.join(' '));
            await page.click('[data-testid="scheme-switch"] [data-scheme="dark"]');
            await sleep(200);
            r.ok('A6 выбор «Тёмная» в меню применяется сразу', (await htmlState(page)).dark);
            await page.focus('[data-testid="scheme-switch"] [data-scheme="system"]');
            await page.keyboard.press('Shift'); // режим клавиатуры для :focus-visible
            await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
            const ring = await page.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
            r.ok('A6 видимое кольцо фокуса с клавиатуры', ring && ring !== 'none', ring);
            await page.screenshot({ path: path.join(SHOTS, 'menu-dark-focus.png'), clip: { x: 880, y: 0, width: 400, height: 520 } });
            await page.setViewport({ width: 390, height: 844 });
            await page.keyboard.press('Escape');
            await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
            await page.click('button[aria-controls], nav button[aria-expanded][aria-label]');
            await sleep(300);
            r.ok('A6 мобильное меню: переключатель схемы есть', !!(await page.$('nav [data-testid="scheme-switch"]')));
            await page.screenshot({ path: path.join(SHOTS, 'mobile-nav-dark.png') });
            await clearAccount(page);
            await ctx.close();
        }

        // ── A7. Изоляция аккаунтов на одном устройстве и перенос между устройствами ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
            await login(page, USERS.alice);
            await page.goto(BASE + '/profile/settings#appearance', { waitUntil: 'networkidle0' });
            await page.waitForSelector('[data-testid="appearance-settings"]');
            await page.click('[data-testid="appearance-settings"] [data-scheme="dark"]');
            await page.click('[data-style-option="glass"]');
            await page.click('[data-accent-option="rose"]');
            await sleep(600);
            const saved = await apiAppearance(page);
            r.ok('A7 A выбрала тёмную + glass + rose — сохранено в аккаунте', saved && saved.scheme === 'dark' && saved.style === 'glass' && saved.accent === 'rose', JSON.stringify(saved));
            await page.screenshot({ path: path.join(SHOTS, 'settings-dark-glass.png') });
            await logout(page);
            const guest = await htmlState(page);
            r.ok('A7 после выхода — настройки гостя (светлая, Classic)', !guest.dark && guest.style === null && guest.accent === null, JSON.stringify(guest));
            const store = await page.evaluate(() => localStorage.getItem('mathlingo.appearance.guest'));
            r.ok('A7 настройки A не попали в ключ гостя', !store || !store.includes('glass'), store);
            await login(page, USERS.bob);
            const b = await htmlState(page);
            r.ok('A7 B видит свои настройки, а не A', !b.dark && b.style === null && b.accent === null, JSON.stringify(b));
            const bAcc = await apiAppearance(page);
            r.ok('A7 у B в аккаунте не появилось чужих настроек', !bAcc || (bAcc.style === 'classic' && bAcc.accent === 'indigo' && bAcc.scheme === 'system'), JSON.stringify(bAcc));
            await ctx.close();
            // «Другое устройство»: чистое хранилище, вход A — её настройки из аккаунта.
            const other = await newPage(browser, { theme: 'light' });
            await login(other.page, USERS.alice);
            const a2 = await htmlState(other.page);
            r.ok('A7 другое устройство: настройки A приходят из аккаунта', a2.dark && a2.style === 'glass' && a2.accent === 'rose', JSON.stringify(a2));
            await clearAccount(other.page);
            await other.ctx.close();
        }

        // ── A8. Админка: переключатель в шапке, окно оформления, свои настройки сотрудника ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            const issues = watch(page);
            await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle0' });
            await page.type('#admin-email', ADMIN.email);
            await page.type('#admin-password', ADMIN.password);
            await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
            await sleep(1200);
            r.ok('A8 в шапке админки — переключатель схемы', !!(await page.$('header [data-testid="scheme-switch"]')));
            await page.click('[data-testid="admin-appearance-button"]');
            await page.waitForSelector('[role="dialog"] [data-testid="appearance-settings"]');
            await page.click('[role="dialog"] [data-style-option="minimal"]');
            await page.click('[role="dialog"] [data-scheme="dark"]');
            await sleep(600);
            const me = await page.evaluate(async () => (await (await fetch('/admin/me', { credentials: 'include' })).json()).appearance);
            r.ok('A8 выбор сотрудника сохранён в его аккаунте', me && me.style === 'minimal' && me.scheme === 'dark', JSON.stringify(me));
            await page.screenshot({ path: path.join(SHOTS, 'admin-dark-minimal-dialog.png') });
            await page.keyboard.press('Escape');
            await page.screenshot({ path: path.join(SHOTS, 'admin-dark-minimal.png') });
            await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
            const out = await htmlState(page);
            r.ok('A8 вне админки — снова настройки гостя этого устройства', !out.dark && out.style === null, JSON.stringify(out));
            await page.goto(BASE + '/admin', { waitUntil: 'networkidle0' });
            await sleep(800);
            const back = await htmlState(page);
            r.ok('A8 возврат в админку — настройки сотрудника', back.dark && back.style === 'minimal', JSON.stringify(back));
            await clearAccount(page, 'admin');
            r.ok('A8 без ошибок JS и CSP', issues.errors.length === 0 && issues.csp.length === 0, [...issues.errors, ...issues.csp].slice(0, 2).join(' | '));
            await ctx.close();
        }

        // ── A9. Шапка админки на узких экранах, 4 языка: без горизонтальной прокрутки ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await page.goto(BASE + '/admin/login', { waitUntil: 'networkidle0' });
            await page.type('#admin-email', ADMIN.email);
            await page.type('#admin-password', ADMIN.password);
            await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
            await sleep(1000);
            const bad = [];
            for (const locale of ['ru', 'en', 'de', 'zh-Hans']) {
                await page.evaluate((l) => localStorage.setItem('mathlingo.locale', l), locale);
                for (const w of [375, 390]) {
                    await page.setViewport({ width: w, height: 800 });
                    await page.goto(BASE + '/admin', { waitUntil: 'networkidle0' });
                    await sleep(500);
                    const m = await page.evaluate(() => {
                        const hdr = document.querySelector('header');
                        const over = [...hdr.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).length;
                        return { scroll: document.documentElement.scrollWidth - window.innerWidth, over, sw: !!hdr.querySelector('[data-testid="scheme-switch"]') };
                    });
                    if (m.scroll > 0 || m.over > 0 || !m.sw) bad.push(`${locale}@${w}: ${JSON.stringify(m)}`);
                    if (w === 375) await page.screenshot({ path: path.join(SHOTS, `admin-header-${locale}-375.png`), clip: { x: 0, y: 0, width: 375, height: 120 } });
                }
            }
            r.ok('A9 шапка админки 375/390 px × 4 языка: без прокрутки и вылезания', bad.length === 0, bad.join('; '));
            await ctx.close();
        }

        // ── A10. Контраст текста на поверхностях стилей (пиксель фона карточки) ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await login(page, USERS.carol);
            const sample = async () => {
                const targets = await page.evaluate(() => {
                    const parse = (c) => c.match(/[\d.]+/g).map(Number);
                    const out = [];
                    for (const card of [...document.querySelectorAll('.card-soft')].slice(0, 8)) {
                        const r = card.getBoundingClientRect();
                        if (r.width < 40 || r.bottom > innerHeight) continue;
                        const leafs = [...card.querySelectorAll('p, span, div, h2, h3')].filter((e) => e.childElementCount === 0 && e.textContent.trim() && e.getBoundingClientRect().width > 0);
                        for (const e of leafs) {
                            if (e.closest('[class*="bg-"]') !== card && e.closest('[class*="bg-"]') && card.contains(e.closest('[class*="bg-"]'))) continue;   // текст на своей подложке
                            const [cr, cg, cb, ca = 1] = parse(getComputedStyle(e).color);
                            out.push({ x: Math.round(r.right - 5), y: Math.round(r.top + r.height / 2), color: [cr, cg, cb, ca], text: e.textContent.trim().slice(0, 20) });
                        }
                    }
                    return out;
                });
                let min = 99, worst = '';
                for (const t of targets) {
                    const b64 = await page.screenshot({ clip: { x: t.x, y: t.y, width: 1, height: 1 }, encoding: 'base64' });
                    const bg = await page.evaluate((src) => new Promise((ok) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.drawImage(i, 0, 0); ok([...g.getImageData(0, 0, 1, 1).data]); }; i.src = 'data:image/png;base64,' + src; }), b64);
                    const mix = t.color.slice(0, 3).map((v, k) => v * t.color[3] + bg[k] * (1 - t.color[3]));
                    const L = (rgb) => { const [a, b, c] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * c; };
                    const l1 = L(mix), l2 = L(bg); const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                    if (cr < min) { min = cr; worst = t.text; }
                }
                return { min: Math.round(min * 100) / 100, worst, n: targets.length };
            };
            const res = {};
            for (const scheme of ['light', 'dark']) {
                for (const style of STYLES) {
                    await page.evaluate((a) => localStorage.setItem('mathlingo.appearance', JSON.stringify(a)), { scheme, style, accent: 'indigo', motion: 'reduced', transparency: 'system' });
                    await page.evaluate(async (a) => {
                        const me = await fetch('/api/me', { credentials: 'include' });
                        await fetch('/api/me/appearance', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' }, body: JSON.stringify(a) });
                    }, { scheme, style, motion: 'reduced' });
                    await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
                    await sleep(500);
                    res[`${scheme}/${style}`] = await sample();
                }
            }
            r.note('A10 минимальный контраст текста в карточках', JSON.stringify(res));
            for (const scheme of ['light', 'dark']) {
                const base = res[`${scheme}/classic`].min;
                for (const style of STYLES.slice(1)) {
                    const v = res[`${scheme}/${style}`];
                    r.ok(`A10 ${scheme}/${style}: контраст не хуже Classic (${v.min} vs ${base})`, v.n > 0 && v.min >= base - 0.25, JSON.stringify(v));
                }
            }
            await clearAccount(page);
            await ctx.close();
        }

        // Итог: у всех учётных записей стенда оформление снова «не выбиралось» —
        // сценарий можно запускать в любом порядке с остальными.
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            const left = [];
            for (const u of [USERS.alice, USERS.bob, USERS.carol]) {
                await login(page, u);
                const a = await apiAppearance(page);
                if (a) left.push(`${u.email}: ${JSON.stringify(a)}`);
                await logout(page);
            }
            r.ok('X после сценария аккаунты учеников без сохранённого оформления', left.length === 0, left.join('; '));
            await ctx.close();
        }

        // ── A11. Прокрутка под замедлением CPU ×4: кадры Classic vs Liquid Glass (замер, не порог) ──
        {
            const { ctx, page } = await newPage(browser, { theme: 'light' });
            await login(page, USERS.carol);
            const cdp = await page.createCDPSession();
            const fps = {};
            for (const style of ['classic', 'glass']) {
                await page.evaluate((st) => localStorage.setItem('mathlingo.appearance', JSON.stringify({ scheme: 'light', style: st })), style);
                await page.goto(BASE + '/profile/settings', { waitUntil: 'networkidle0' });
                await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
                fps[style] = await page.evaluate(() => new Promise((ok) => {
                    let frames = 0; const t0 = performance.now(); let y = 0;
                    const step = () => { frames++; y += 40; window.scrollTo(0, y); if (performance.now() - t0 < 2000) requestAnimationFrame(step); else ok(Math.round(frames / ((performance.now() - t0) / 1000))); };
                    requestAnimationFrame(step);
                }));
                await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
            }
            r.note('A11 кадров/с при прокрутке, CPU ×4 (headless, без GPU)', JSON.stringify(fps));
            await ctx.close();
        }
    } catch (e) {
        r.ok('исключение в прогоне', false, String(e && e.stack || e).slice(0, 500));
    } finally {
        await browser.close();
        r.finish();
    }
})();
