// Матрица: 3 ширины × 4 языка × 2 темы на публичных и учебных страницах.
// Проверяет <html lang>, отсутствие горизонтальной прокрутки, неподставленных
// ключей и {{…}}, нарушений CSP и ошибок JS; делает скриншоты в output/.
// Оставшаяся кириллица на неру-страницах собирается как ДАННЫЕ (NOTE): часть
// разделов ещё не переведена, а содержимое банка (условия) — на русском.
const path = require('node:path');
const { BASE, OUT, USERS, LOCALES, WIDTHS, THEMES, sleep, launch, watch, presetStorage, login, reporter, apiFetch } = require('./lib.cjs');

const GUEST_PAGES = ['/', '/login', '/register'];
const AUTH_PAGES = ['/dashboard', '/exam/train', '/profile', '/profile/settings'];
const NS = 'common|navigation|auth|landing|dashboard|profile|exam|cookies|mascot|assistant|errors';
const RAW_KEY = new RegExp(`\\b(${NS})[.:][a-zA-Z_]+\\.?[a-zA-Z_]*\\b|\\{\\{`);

async function inspect(page) {
    return page.evaluate((rawKeySource) => {
        const raw = new RegExp(rawKeySource);
        // Текст интерфейса без содержимого банка (помечено lang="ru").
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const cyr = new Set();
        let rawHit = null;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = n.textContent.trim();
            if (!text || n.parentElement.closest('script,style,[lang="ru"],[aria-hidden="true"]')) continue;
            if (/[А-Яа-яЁё]/.test(text)) cyr.add(text.slice(0, 60));
            if (!rawHit && raw.test(text)) rawHit = text.slice(0, 80);
        }
        // Шапка: видимые ссылки и кнопки не налезают друг на друга и не
        // обрезаются краем окна (scrollWidth этого не видит — у nav fixed).
        const header = [];
        const nav = document.querySelector('nav');
        if (nav) {
            const items = [...nav.querySelectorAll('a, button')]
                .map((el) => [el, el.getBoundingClientRect()])
                .filter(([el, r]) => r.width > 0 && r.height > 0 && r.top < 64 && getComputedStyle(el).visibility !== 'hidden');
            const name = (el) => (el.innerText || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 20);
            // Текст внутри элемента шире самого элемента (налезает на соседа).
            for (const [el, r] of items) {
                for (const t of el.querySelectorAll('span')) {
                    // Визуально скрытый текст (sr-only: блок 1×1 px) не видно —
                    // налезать ему не на что; для экранных дикторов он остаётся.
                    let hidden = false;
                    for (let n = t; n && n !== el; n = n.parentElement) if (n.getBoundingClientRect().width <= 1) { hidden = true; break; }
                    if (hidden) continue;
                    const tr = t.getBoundingClientRect();
                    if (t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).textOverflow !== 'ellipsis') header.push(`текст шире блока: ${name(el)}`);
                    if (tr.right > r.right + 1) header.push(`текст за границей: ${name(el)}`);
                }
                if (r.left < -1 || r.right > window.innerWidth + 1) header.push(`за краем: ${name(el)}`);
            }
            for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
                const [a, ra] = items[i], [b, rb] = items[j];
                if (a.contains(b) || b.contains(a)) continue;
                const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
                const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
                if (ox > 1 && oy > 1) header.push(`пересечение: ${name(a)} × ${name(b)}`);
            }
        }
        const doc = document.documentElement;
        return {
            header,
            lang: doc.lang,
            overflow: doc.scrollWidth - window.innerWidth,
            rawHit,
            cyrillic: [...cyr],
        };
    }, RAW_KEY.source);
}

(async () => {
    const browser = await launch();
    const r = reporter('i18n-matrix');
    const leftovers = {};
    for (const locale of LOCALES) {
        for (const theme of THEMES) {
            // Отдельный контекст: свои localStorage и куки на каждую комбинацию.
            const ctx = await browser.createBrowserContext();
            const page = await ctx.newPage();
            const issues = watch(page);
            await presetStorage(page, { locale, theme });
            // Сначала гостевые страницы на всех ширинах, затем один вход и
            // учебные страницы (вход — один раз: лимит частоты входа).
            for (const [pages, auth] of [[GUEST_PAGES, false], [AUTH_PAGES, true]]) {
                if (auth) {
                    await login(page, USERS.alice);
                    // Язык аккаунта = язык этой комбинации (аккаунт важнее устройства).
                    await apiFetch(page, 'PUT', '/api/me/locale', { locale });
                }
                for (const width of WIDTHS) {
                    await page.setViewport({ width, height: width < 500 ? 812 : 900 });
                    for (const route of pages) {
                        await page.goto(BASE + route, { waitUntil: 'networkidle0' }).catch(() => {});
                        await sleep(400);
                        const id = `${locale}/${theme}/${width}${route}`;
                        const info = await inspect(page);
                        r.ok(`${id} lang`, info.lang === locale, info.lang);
                        r.ok(`${id} без горизонтальной прокрутки`, info.overflow <= 1, `${info.overflow}px`);
                        r.ok(`${id} без сырых ключей`, !info.rawHit, info.rawHit);
                        r.ok(`${id} шапка без наложений и обрезки`, info.header.length === 0, info.header.join('; '));
                        if (locale !== 'ru') for (const t of info.cyrillic) (leftovers[`${locale}${route}`] ??= new Set()).add(t);
                        const file = `${locale}_${theme}_${width}_${route.replace(/\//g, '_') || 'home'}.png`;
                        await page.screenshot({ path: path.join(OUT, file), fullPage: width !== 1440 });
                    }
                }
                if (auth) {
                    await apiFetch(page, 'PUT', '/api/me/locale', { locale: null });
                    await page.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
                    await sleep(800);
                }
            }
            r.ok(`${locale}/${theme} CSP без нарушений`, issues.csp.length === 0, issues.csp.slice(0, 2).join(' | '));
            r.ok(`${locale}/${theme} без ошибок JS`, issues.errors.length === 0, issues.errors.slice(0, 2).join(' | '));
            r.ok(`${locale}/${theme} без запросов к Google Fonts (согласие отклонено)`, issues.googleFonts.length === 0, issues.googleFonts[0]);
            await ctx.close();
        }
    }
    for (const [key, set] of Object.entries(leftovers)) r.note(`кириллица ${key}`, [...set].slice(0, 6).join(' ¦ '));
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
