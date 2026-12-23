// Чубзик V2: «один Чубзик — много мест», настройки «Мой Чубзик», favicon.
//
//  MJ-L*  лендинг (гость): hero → демо → возможности → призыв → шапка и обратно
//  MJ-D*  дашборд: приветствие ↔ шапка, связанное с прокруткой
//  MJ-R*  другие маршруты, «уменьшить движение», перезагрузка в середине страницы
//  MJ-P*  настройки «Мой Чубзик»: черновик, сохранение, ошибка, выход, другой аккаунт
//  MJ-F*  favicon: статичный V2, персональный, сброс при выходе
//  MJ-X*  быстрая прокрутка, ссылка на раздел, назад, баннер cookies, смена языка, вход/регистрация
//  MJ-A*  режим проверки знаний (замер): нейтральный Чубзик без подсказок
//
// Кадры перелёта и скриншоты — в OUT_DIR (journey-*.png).
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, apiFetch, reporter } = require('./lib.cjs');

const r = reporter('mascot-journey');

/** Состояние слоя и якорей прямо из страницы. */
function snapshot(page) {
    return page.evaluate(() => {
        const layer = document.querySelector('[data-testid="mascot-journey"]');
        // Где Чубзик на самом деле: у пары «приветствие ↔ шапка» в конце пути — шапка.
        const anchor = layer?.dataset.target || layer?.dataset.anchor || '';
        const el = anchor ? document.querySelector(`[data-mascot-anchor="${anchor}"]`) : null;
        const a = el?.getBoundingClientRect();
        const size = Math.min(a?.width ?? 0, a?.height ?? 0);
        const svg = layer?.querySelector('svg');
        // Видимые Чубзики в окне (без скрытого источника favicon).
        const visible = [...document.querySelectorAll('[data-testid="chubzik"]')].filter((s) => {
            if (s.closest('[hidden]')) return false;
            const b = s.getBoundingClientRect();
            if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight) return false;
            let n = s;
            while (n && n !== document.body) { if (getComputedStyle(n).visibility === 'hidden' || getComputedStyle(n).display === 'none') return false; n = n.parentElement; }
            return true;
        }).length;
        return {
            anchor,
            traveling: layer?.dataset.traveling === 'true',
            layerZ: layer ? getComputedStyle(layer).zIndex : '',
            x: Number(layer?.dataset.x), y: Number(layer?.dataset.y), size: Number(layer?.dataset.size),
            ax: a ? a.left + (a.width - size) / 2 : NaN, ay: a ? a.top + (a.height - size) / 2 : NaN, asize: size,
            visible, form: layer?.dataset.form, palette: svg?.dataset.palette, style: svg?.dataset.style,
            emotion: svg?.dataset.emotion, motion: svg?.dataset.motion,
            scrollY, docH: document.documentElement.scrollHeight,
        };
    });
}
const atRest = (s) => Math.abs(s.x - s.ax) <= 2 && Math.abs(s.y - s.ay) <= 2 && Math.abs(s.size - s.asize) <= 2;

/** Клик по логотипу проходит сквозь слой Чубзика. */
function logoClickable(page) {
    return page.evaluate(() => {
        const link = document.querySelector('[data-testid="brand-logo"]');
        const wm = link?.querySelector('[data-testid="wordmark"]');
        const slot = link?.querySelector('[data-mascot-anchor="header"]');
        const ok = (el) => {
            if (!el) return true;
            const b = el.getBoundingClientRect();
            if (b.width < 2) return true; // текст скрыт на узком экране
            const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return !!hit && link.contains(hit);
        };
        return ok(wm) && ok(slot);
    });
}

async function scrollTo(page, y, settle = 900) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    await sleep(settle);
}

/** Суммарный CLS со старта страницы. */
async function trackCls(page) {
    await page.evaluateOnNewDocument(() => {
        window.__cls = 0;
        new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
            .observe({ type: 'layout-shift', buffered: true });
    });
}

async function landing(browser, width, theme) {
    const tag = `${width}-${theme}`;
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const issues = watch(page);
    await page.setViewport({ width, height: width < 500 ? 812 : 900 });
    await presetStorage(page, { theme, locale: 'ru' });
    await trackCls(page);
    const apiCalls = [];
    page.on('request', (q) => { const u = new URL(q.url()); if (u.pathname.startsWith('/api/') && u.pathname !== '/api/me') apiCalls.push(`${q.method()} ${u.pathname}`); });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(1200);

    let s = await snapshot(page);
    r.ok(`MJ-L01 ${tag} наверху один Чубзик — в hero, слот шапки пуст`, s.anchor === 'hero' && s.visible === 1 && s.form === 'full', JSON.stringify(s));
    r.ok(`MJ-L02 ${tag} стоит точно на месте hero (±2 px)`, atRest(s), JSON.stringify(s));
    r.ok(`MJ-L03 ${tag} логотип кликабелен сквозь слой`, await logoClickable(page));
    await page.screenshot({ path: path.join(OUT, `journey-landing-${tag}-top.png`) });

    // Медленная прокрутка вниз: последовательность якорей и проверки на каждом шаге.
    const seen = [];
    let restOk = true, singleOk = true, logoOk = true;
    const step = Math.round((width < 500 ? 812 : 900) * 0.35);
    for (let y = 0; ; y += step) {
        await scrollTo(page, y, 800);
        s = await snapshot(page);
        if (seen.at(-1) !== s.anchor) seen.push(s.anchor);
        if (!s.traveling && !atRest(s)) { restOk = false; console.log('  not at rest', tag, JSON.stringify(s)); }
        if (s.visible > 1) { singleOk = false; console.log('  >1 mascot', tag, JSON.stringify(s)); }
        if (!(await logoClickable(page))) { logoOk = false; console.log('  logo blocked', tag, y); }
        if (y + innerHeightOf(width) >= s.docH) break;
    }
    const down = seen.filter((a) => a !== 'header');
    const expected = width >= 768 ? ['hero', 'demo', 'features', 'cta'] : ['hero', 'demo', 'features'];
    r.ok(`MJ-L04 ${tag} вниз: ${expected.join(' → ')} (шапка между ними)`, JSON.stringify(down) === JSON.stringify(expected), seen.join(' → '));
    r.ok(`MJ-L05 ${tag} в покое всегда на месте своего якоря (±2 px)`, restOk);
    r.ok(`MJ-L06 ${tag} не больше одного Чубзика в окне`, singleOk);
    r.ok(`MJ-L07 ${tag} логотип не перекрыт ни на одном шаге`, logoOk);

    // Обратно вверх — тот же путь в обратном порядке.
    const back = [];
    for (let y = s.scrollY; y >= 0; y -= step) {
        await scrollTo(page, y, 700);
        const b = await snapshot(page);
        if (back.at(-1) !== b.anchor) back.push(b.anchor);
        if (y === 0) break;
        if (y - step < 0) { await scrollTo(page, 0, 900); const t = await snapshot(page); if (back.at(-1) !== t.anchor) back.push(t.anchor); break; }
    }
    r.ok(`MJ-L08 ${tag} вверх: обратный путь до hero`, JSON.stringify(back.filter((a) => a !== 'header')) === JSON.stringify([...expected].reverse()), back.join(' → '));

    // Демо: настоящий ввод, подсказки, реакции; без обращений к API.
    await page.evaluate(() => document.querySelector('[data-testid="hint-demo"]').scrollIntoView({ block: 'center' }));
    await sleep(1200);
    s = await snapshot(page);
    r.ok(`MJ-L09 ${tag} у демо Чубзик сидит в демо`, s.anchor === 'demo' && atRest(s), JSON.stringify(s));
    const empty = await page.$eval('[data-testid="hint-demo-input"]', (i) => i.value);
    r.ok(`MJ-L10 ${tag} поле ответа пустое при первом показе`, empty === '');
    await page.type('[data-testid="hint-demo-input"]', '7');
    await page.click('[data-testid="hint-demo-check"]');
    await sleep(300);
    s = await snapshot(page);
    const fb1 = await page.$eval('[data-feedback]', (e) => e.dataset.feedback);
    r.ok(`MJ-L11 ${tag} неверный ответ → поддержка (encouraging)`, fb1 === 'wrong' && s.emotion === 'encouraging', `${fb1} ${s.emotion}`);
    await page.click('[data-testid="hint-demo-hint"]');
    // Подсказка видна сразу; Чубзик сначала коротко задумывается (≈ 0,45 с),
    // затем показывает идею.
    const hintShown = await page.$$eval('[data-testid="hint-demo-hints"] li', (l) => l.length).catch(() => 0);
    await sleep(200);
    const s0 = await snapshot(page);
    await sleep(500);
    s = await snapshot(page);
    r.ok(`MJ-L12 ${tag} подсказка → Чубзик задумывается, затем показывает идею (point)`, hintShown > 0 && (s0.emotion === 'thinking' || s0.motion === 'point') && s.motion === 'point', `подсказок сразу: ${hintShown}; ${s0.emotion}/${s0.motion} → ${s.motion}`);
    await page.click('[data-testid="hint-demo-input"]', { clickCount: 3 });
    await page.type('[data-testid="hint-demo-input"]', '5');
    await page.click('[data-testid="hint-demo-check"]');
    await sleep(300);
    s = await snapshot(page);
    r.ok(`MJ-L13 ${tag} верный ответ → празднует`, s.motion === 'celebrate', s.motion);
    r.ok(`MJ-L14 ${tag} демо не обращается к API (подсказки — локальные)`, apiCalls.length === 0, apiCalls.join(', '));
    await page.screenshot({ path: path.join(OUT, `journey-landing-${tag}-demo.png`) });
    const clsL = await page.evaluate(() => window.__cls);
    r.ok(`MJ-L15 ${tag} CLS < 0.02`, clsL < 0.02, String(clsL));
    r.note(`MJ-L15n ${tag} CLS`, clsL.toFixed(4));
    r.ok(`MJ-L16 ${tag} без ошибок и нарушений CSP`, !issues.errors.length && !issues.csp.length, [...issues.errors, ...issues.csp].join(' | '));
    await ctx.close();
}
const innerHeightOf = (w) => (w < 500 ? 812 : 900);

/** Шапка закрывает hero на 30–60 % — Чубзик не рисуется поверх логотипа. */
async function heroUnderHeader(browser) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await presetStorage(page, { theme: 'light' });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(1000);
    const hero = await page.$eval('[data-mascot-anchor="hero"]', (e) => { const b = e.getBoundingClientRect(); return { top: b.top + scrollY, h: b.height }; });
    let ok = true;
    for (const frac of [0.3, 0.45, 0.6]) {
        await scrollTo(page, hero.top - 64 + hero.h * frac, 900);
        const s = await snapshot(page);
        const click = await logoClickable(page);
        // Поверх шапки слой бывает только в ней самой / в перелёте.
        const zOk = s.anchor === 'header' || s.layerZ === '45';
        if (!click || !zOk) { ok = false; console.log('  hero/header', frac, JSON.stringify(s), click); }
        await page.screenshot({ path: path.join(OUT, `journey-landing-hero-under-header-${Math.round(frac * 100)}.png`), clip: { x: 0, y: 0, width: 1440, height: 400 } });
    }
    r.ok('MJ-L17 hero наполовину под шапкой: Чубзик под шапкой, логотип кликабелен', ok);
    await ctx.close();
}

async function dashboard(browser, width) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const issues = watch(page);
    await page.setViewport({ width, height: width < 500 ? 812 : 900 });
    await presetStorage(page, { theme: 'light', locale: 'ru' });
    await trackCls(page);
    await login(page, USERS.alice);
    await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
    await sleep(1200);
    let s = await snapshot(page);
    r.ok(`MJ-D01 ${width} наверху один Чубзик — в приветствии`, s.anchor === 'welcome' && s.visible === 1 && atRest(s), JSON.stringify(s));
    r.ok(`MJ-D02 ${width} логотип кликабелен`, await logoClickable(page));

    // Прокрутка по 10 px: размер и высота меняются монотонно, без скачков.
    // CLS меряем только на прокрутке: загрузка данных кабинета — не про Чубзика.
    await page.evaluate(() => { window.__cls = 0; });
    const frames = [];
    for (let y = 0; y <= 260; y += 10) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(60);
        frames.push(await snapshot(page));
    }
    const mono = frames.every((f, i) => i === 0 || (f.size <= frames[i - 1].size + 0.5 && f.y <= frames[i - 1].y + 0.5));
    const maxJump = Math.max(...frames.slice(1).map((f, i) => Math.hypot(f.x - frames[i].x, f.y - frames[i].y)));
    r.ok(`MJ-D03 ${width} вниз: путь в шапку монотонный`, mono, frames.map((f) => `${f.anchor}:${f.size.toFixed(0)}@${f.y.toFixed(0)}`).join(' '));
    r.ok(`MJ-D04 ${width} без телепортации (шаг ≤ 40 px за 10 px прокрутки)`, maxJump <= 40, String(maxJump));
    const end = frames.at(-1);
    r.ok(`MJ-D05 ${width} в конце — в шапке, упрощённая голова`, end.anchor === 'header' && end.form === 'icon' && Math.abs(end.size - 36) <= 2, JSON.stringify(end));
    r.ok(`MJ-D06 ${width} не больше одного Чубзика на всём пути`, frames.every((f) => f.visible <= 1));

    // Кадры для отчёта.
    for (const y of [0, 20, 36, 42, 46, 50, 56, 70, 90, 120]) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(120);
        await page.screenshot({ path: path.join(OUT, `journey-dashboard-${width}-${String(y).padStart(3, '0')}.png`), clip: { x: 0, y: 0, width: Math.min(width, 700), height: 260 } });
    }
    const up = [];
    for (let y = 260; y >= 0; y -= 10) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(60);
        up.push(await snapshot(page));
    }
    const monoUp = up.every((f, i) => i === 0 || (f.size >= up[i - 1].size - 0.5 && f.y >= up[i - 1].y - 0.5));
    r.ok(`MJ-D07 ${width} вверх: тот же путь обратно в приветствие`, monoUp && up.at(-1).anchor === 'welcome' && atRest(up.at(-1)), JSON.stringify(up.at(-1)));
    const cls = await page.evaluate(() => window.__cls);
    r.ok(`MJ-D08 ${width} CLS при прокрутке < 0.02`, cls < 0.02, String(cls));
    r.note(`MJ-D08n ${width} CLS при прокрутке`, cls.toFixed(4));

    // Другой маршрут — компактный Чубзик в шапке.
    await page.goto(BASE + '/games', { waitUntil: 'networkidle0' });
    await sleep(800);
    s = await snapshot(page);
    r.ok(`MJ-R01 ${width} /games: Чубзик в шапке, виден`, s.anchor === 'header' && s.visible === 1 && atRest(s), JSON.stringify(s));
    r.ok(`MJ-R02 ${width} без ошибок и CSP`, !issues.errors.length && !issues.csp.length, [...issues.errors, ...issues.csp].join(' | '));
    await ctx.close();
}

async function reducedAndRestore(browser) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await presetStorage(page, { theme: 'dark' });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(800);
    await page.evaluate(() => document.querySelector('[data-testid="hint-demo"]').scrollIntoView({ block: 'center' }));
    await sleep(120);
    const s = await snapshot(page);
    r.ok('MJ-R03 «уменьшить движение»: сразу на месте, без перелёта', s.anchor === 'demo' && !s.traveling && atRest(s), JSON.stringify(s));
    const anim = await page.$eval('[data-testid="mascot-journey"] svg .ck-root', (e) => getComputedStyle(e).animationName);
    r.ok('MJ-R04 «уменьшить движение»: анимации выключены', anim === 'none', anim);

    // Перезагрузка и сразу переход к середине страницы (как восстановление
    // прокрутки или ссылка на раздел): Чубзик сразу на видимом якоре.
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate(() => document.querySelector('[data-mascot-anchor="features"]').scrollIntoView({ block: 'center' }));
    await sleep(1500);
    const after = await snapshot(page);
    r.ok('MJ-R05 переход к середине сразу после загрузки — на видимом якоре', after.scrollY > 0 && after.anchor === 'features' && atRest(after) && after.visible === 1, JSON.stringify(after));
    await page.setViewport({ width: 768, height: 900 });
    await sleep(1200);
    const resized = await snapshot(page);
    r.ok('MJ-R06 после смены ширины — снова точно на якоре', atRest(resized), JSON.stringify(resized));
    await ctx.close();
}

async function restrictedMode(browser) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const issues = watch(page);
    await page.setViewport({ width: 768, height: 900 });
    await presetStorage(page, { theme: 'light', locale: 'en' });
    const hintCalls = [];
    page.on('request', (q) => { if (/\/hint/.test(q.url())) hintCalls.push(q.url()); });
    await login(page, USERS.bob);
    // Язык аккаунта мог остаться от других сценариев — задаём явно.
    await apiFetch(page, 'PUT', '/api/me/locale', { locale: 'en' });
    await page.goto(BASE + '/games/quiz/pre', { waitUntil: 'networkidle0' });
    await page.waitForFunction(() => document.documentElement.lang === 'en', { timeout: 5000 }).catch(() => {});
    await page.waitForSelector('[data-testid="assistant-restricted"]', { timeout: 8000 }).catch(() => {});
    const note = await page.$eval('[data-testid="assistant-restricted"]', (n) => ({
        text: n.textContent, emotion: n.querySelector('svg').dataset.emotion, animated: n.querySelector('svg').dataset.paused,
    })).catch(() => null);
    r.ok('MJ-A01 замер: нейтральный неподвижный Чубзик и пояснение (en)', !!note && note.emotion === 'neutral' && note.animated === 'true' && !/[А-Яа-я]/.test(note.text), JSON.stringify(note));
    r.ok('MJ-A02 замер: нет панели помощника и запросов подсказок', !(await page.$('[data-testid="assistant"], [data-testid="assistant-expand"]')) && hintCalls.length === 0, hintCalls.join(','));
    r.ok('MJ-A03 без ошибок и CSP', !issues.errors.length && !issues.csp.length, [...issues.errors, ...issues.csp].join(' | '));
    await apiFetch(page, 'PUT', '/api/me/locale', { locale: null }); // не оставляем следов для других сценариев
    await ctx.close();
}

/** Быстрая прокрутка, ссылка на раздел, назад/вперёд, баннер cookies, смена языка, вход/регистрация. */
async function landingExtras(browser) {
    // Быстрая прокрутка вниз и разворот посреди перелёта.
    let ctx = await browser.createBrowserContext();
    let page = await ctx.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await presetStorage(page, { theme: 'light' });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(800);
    let maxVisible = 0;
    const docH = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < docH; y += 140) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(30);
        maxVisible = Math.max(maxVisible, (await snapshot(page)).visible);
    }
    for (let y = docH; y > docH / 2; y -= 140) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(30);
        maxVisible = Math.max(maxVisible, (await snapshot(page)).visible);
    }
    await sleep(1200);
    let s = await snapshot(page);
    r.ok('MJ-X01 быстрая прокрутка с разворотом: всегда ≤ 1 Чубзика, в конце точно на якоре', maxVisible <= 1 && atRest(s) && !s.traveling, `${maxVisible} ${JSON.stringify(s)}`);

    // Назад/вперёд: лендинг (возможности) → вход → назад.
    await page.evaluate(() => document.querySelector('[data-mascot-anchor="features"]').scrollIntoView({ block: 'center' }));
    await sleep(900);
    await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
    await sleep(900);
    s = await snapshot(page);
    r.ok('MJ-X02 /login: один Чубзик — у формы, место в шапке пустое', s.anchor === 'auth' && s.visible === 1 && atRest(s), JSON.stringify(s));
    await page.goBack({ waitUntil: 'networkidle0' });
    await sleep(1500);
    s = await snapshot(page);
    r.ok('MJ-X03 назад на лендинг: на видимом якоре, один Чубзик', atRest(s) && s.visible === 1, JSON.stringify(s));
    await page.goto(BASE + '/register', { waitUntil: 'networkidle0' });
    await sleep(900);
    s = await snapshot(page);
    r.ok('MJ-X04 /register: один Чубзик — у формы', s.anchor === 'auth' && s.visible === 1 && atRest(s), JSON.stringify(s));

    // Ссылка на раздел: где бы ни оказалась прокрутка — Чубзик на своём месте.
    await page.goto(BASE + '/#demo', { waitUntil: 'networkidle0' });
    await sleep(1500);
    s = await snapshot(page);
    r.ok('MJ-X05 переход по ссылке /#demo: на видимом якоре', atRest(s) && s.visible === 1, JSON.stringify(s));

    // Смена языка в футере, пока Чубзик в демо (перенос строк меняет вёрстку).
    await page.evaluate(() => document.querySelector('[data-testid="hint-demo"]').scrollIntoView({ block: 'center' }));
    await sleep(1000);
    for (const l of ['de', 'zh-Hans', 'ru']) {
        await page.select('[data-testid="footer-language"]', l);
        await page.waitForFunction((l) => document.documentElement.lang === l, {}, l);
        await page.evaluate(() => document.querySelector('[data-testid="hint-demo"]').scrollIntoView({ block: 'center' }));
        await sleep(1200);
        s = await snapshot(page);
        r.ok(`MJ-X06 смена языка → ${l}: снова точно на якоре`, atRest(s) && s.visible === 1, JSON.stringify(s));
    }
    await ctx.close();

    // Баннер cookies (без сохранённого решения) на 375 px.
    ctx = await browser.createBrowserContext();
    page = await ctx.newPage();
    await page.setViewport({ width: 375, height: 812 });
    await presetStorage(page, { theme: 'light', consent: null });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="cookie-banner"]');
    let bannerOk = true, coveredOk = true;
    const docH2 = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < docH2; y += 280) {
        await scrollTo(page, y, 800);
        const res = await page.evaluate(() => {
            const banner = document.querySelector('[data-testid="cookie-banner"]');
            const bt = banner.getBoundingClientRect().top;
            const clickable = [...banner.querySelectorAll('button')].every((b) => {
                const q = b.getBoundingClientRect();
                const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
                return hit && b.contains(hit);
            });
            const layer = document.querySelector('[data-testid="mascot-journey"]');
            const a = document.querySelector(`[data-mascot-anchor="${layer.dataset.anchor}"]`).getBoundingClientRect();
            // Видимая над баннером часть выбранного места (для шапки — всегда).
            const vis = layer.dataset.anchor === 'header' ? 1 : Math.max(0, Math.min(a.bottom, bt) - Math.max(a.top, 64)) / a.height;
            return { clickable, vis };
        });
        if (!res.clickable) bannerOk = false;
        if (res.vis < 0.25) { coveredOk = false; console.log('  under banner', y, JSON.stringify(res)); }
    }
    r.ok('MJ-X07 баннер cookies: кнопки кликабельны на всех шагах', bannerOk);
    r.ok('MJ-X08 баннер cookies: Чубзик не сидит на месте, закрытом баннером', coveredOk);
    await ctx.close();
}

async function preferencesAndFavicon(browser) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const issues = watch(page);
    await page.setViewport({ width: 1440, height: 900 });
    await presetStorage(page, { theme: 'light', locale: 'ru' });
    const faviconHref = () => page.$eval('link[rel~="icon"][type="image/svg+xml"]', (l) => l.getAttribute('href'));
    const faviconRenders = () => page.evaluate(async () => {
        const href = document.querySelector('link[rel~="icon"][type="image/svg+xml"]').href;
        const img = new Image();
        img.src = href;
        await img.decode().catch(() => {});
        return img.naturalWidth > 0;
    });

    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    r.ok('MJ-F01 гость: статичный favicon V2', (await faviconHref()) === '/favicon.svg' && (await faviconRenders()));
    const pngs = await page.evaluate(async () => Promise.all(['/favicon-32.png', '/apple-touch-icon.png', '/icons/icon-192.png', '/icons/icon-512.png', '/manifest.webmanifest']
        .map(async (u) => (await fetch(u)).status)));
    r.ok('MJ-F02 PNG-иконки и манифест отдаются', pngs.every((x) => x === 200), pngs.join(','));

    await login(page, USERS.alice);
    await apiFetch(page, 'PUT', '/api/me/mascot', { palette: null, style: null, animations: null });
    await page.goto(BASE + '/profile/settings', { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="mascot-settings"]');
    await page.evaluate(() => document.querySelector('[data-testid="mascot-settings"]').scrollIntoView());
    await page.click('[data-testid="mascot-palettes"] input[value="ginger"]');
    await page.click('[data-testid="mascot-styles"] input[value="emo"]');
    await sleep(200);
    let s = await snapshot(page);
    const previewPalette = await page.$eval('[data-testid="mascot-settings"] svg[role="img"]', (e) => e.dataset.palette);
    r.ok('MJ-P01 черновик: превью меняется, шапка — ещё сохранённый вид', previewPalette === 'ginger' && s.palette === 'classic', `${previewPalette} ${s.palette}`);
    await page.screenshot({ path: path.join(OUT, 'journey-settings-draft.png'), fullPage: false });

    await page.click('[data-testid="mascot-save"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="mascot-status"]').textContent.length > 0, { timeout: 5000 });
    await sleep(400);
    s = await snapshot(page);
    r.ok('MJ-P02 сохранение: Чубзик в шапке обновился без перезагрузки', s.palette === 'ginger' && s.style === 'emo', JSON.stringify(s));
    const fav = await faviconHref();
    r.ok('MJ-F03 персональный favicon: data:-SVG, рисуется', fav.startsWith('data:image/svg+xml') && (await faviconRenders()), fav.slice(0, 60));
    const me = await apiFetch(page, 'GET', '/api/me');
    r.ok('MJ-P03 сохранено на сервере', me.data?.mascot?.palette === 'ginger' && me.data?.mascot?.style === 'emo', JSON.stringify(me.data?.mascot));
    r.ok('MJ-P04 в localStorage ничего о Чубзике', !(await page.evaluate(() => Object.keys(localStorage).some((k) => /mascot|chubzik/i.test(k)))));

    // Ошибка сохранения: откат и сообщение с повтором.
    await page.setRequestInterception(true);
    const failer = (q) => (q.url().endsWith('/api/me/mascot') && q.method() === 'PUT' ? q.respond({ status: 500, contentType: 'application/json', body: '{"detail":"fail"}' }) : q.continue());
    page.on('request', failer);
    await page.click('[data-testid="mascot-palettes"] input[value="ocean"]');
    await page.click('[data-testid="mascot-save"]');
    await page.waitForSelector('[data-testid="mascot-retry"]', { timeout: 5000 }).catch(() => {});
    await sleep(300);
    s = await snapshot(page);
    r.ok('MJ-P05 ошибка: сообщение с повтором, шапка откатилась к сохранённому', !!(await page.$('[data-testid="mascot-retry"]')) && s.palette === 'ginger', s.palette);
    page.off('request', failer);
    await page.setRequestInterception(false);

    await page.reload({ waitUntil: 'networkidle0' });
    await sleep(600);
    s = await snapshot(page);
    r.ok('MJ-P06 после перезагрузки — сохранённый вид', s.palette === 'ginger' && s.style === 'emo', `${s.palette}/${s.style}`);

    await page.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await sleep(1200);
    s = await snapshot(page);
    r.ok('MJ-P07 выход: классический Чубзик и исходный favicon', s.palette === 'classic' && s.style === 'classic' && (await faviconHref()) === '/favicon.svg', `${s.palette} ${await faviconHref()}`);
    await login(page, USERS.carol);
    s = await snapshot(page);
    r.ok('MJ-P08 другой аккаунт: его вид (классический), не прошлый', s.palette === 'classic', s.palette);
    await page.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' });
    await sleep(800);
    await login(page, USERS.alice);
    s = await snapshot(page);
    r.ok('MJ-F04 повторный вход: выбор аккаунта вернулся (и favicon)', s.palette === 'ginger' && (await faviconHref()).startsWith('data:'), s.palette);
    await page.screenshot({ path: path.join(OUT, 'journey-dashboard-ginger-emo.png'), clip: { x: 0, y: 0, width: 900, height: 260 } });
    await apiFetch(page, 'PUT', '/api/me/mascot', { palette: null, style: null, animations: null });
    r.ok('MJ-P09 без ошибок и CSP', !issues.errors.length && !issues.csp.length, [...issues.errors, ...issues.csp].join(' | '));
    await ctx.close();
}

(async () => {
    const browser = await launch();
    try {
        for (const [w, theme] of [[1440, 'light'], [768, 'dark'], [375, 'light']]) await landing(browser, w, theme);
        await heroUnderHeader(browser);
        await landingExtras(browser);
        for (const w of [1440, 375]) await dashboard(browser, w);
        await reducedAndRestore(browser);
        await restrictedMode(browser);
        await preferencesAndFavicon(browser);
    } catch (e) {
        r.ok('MJ-XX сценарий завершился без исключения', false, String(e?.stack || e));
    } finally {
        await browser.close();
        r.finish();
    }
})();
