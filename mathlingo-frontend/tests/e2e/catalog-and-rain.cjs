// Каталог игр: вход сверху и возврат на место; «Вилка дождя» на телефоне.
//
// Каталог (375 и 1280 px, светлая и тёмная тема):
//   C1 с прокрученного дашборда ссылка «Игры» открывает каталог сверху;
//   C2 фильтр уровня → карточка ниже первого экрана → «Ко всем играм»:
//      тот же уровень, карточка там же на экране (±4 px), фокус на ней;
//   C3 «Показать все игры» → карточка → «Назад» браузера: фильтр и позиция те же;
//   C4 снова с дашборда — каталог сверху (снимок возврата не перехватывает вход);
//   C5 та же игра, что выбирали в каталоге, открыта не из каталога (прямой адрес;
//      SPA-переход с дашборда) → «Ко всем играм» — каталог сверху; из каталога — к карточке.
// «Вилка дождя» (375 px, светлая и тёмная):
//   W1 кнопки границ ‹ › не меньше 44×44 px;
//   W2 подписи замеров на графике и над кусками — не мельче 11 px на экране,
//      не налезают друг на друга, цвет контрастен фону карточки;
//   W3 верх 2 → 0: причина и кнопка › обе видны под шапкой, без прокрутки;
//   W4 › → 2: «Пересчитано», карточка с подсказкой на экране.
//
// Стенд: python tests/e2e/local_stand.py (порт 8765), сборка уже в dist.
//   NODE_PATH=<puppeteer-core> CHROME_PATH=/usr/bin/chromium node tests/e2e/catalog-and-rain.cjs
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, reporter } = require('./lib.cjs');

const r = reporter('catalog-and-rain');
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `catrain-${name}.png`) });

/** Игры, у страницы которых есть «← Ко всем играм» (список уровней). */
const WITH_BACK = new Set(['number-line', 'balance-scales', 'speed-math', 'gauss_jordan', 'eigen_arrow', 'breach_echelon',
    'rank_recipe', 'basis_empire', 'velocity_run', 'growth_garden', 'tangent_beat', 'brake_line', 'rain_bracket',
    'integrator_shield', 'exposure_frame', 'wind_throw', 'convergence_solitaire', 'infinite_descent', 'infinite_deck', 'limit_reach']);

const waitPath = (page, re) => page.waitForFunction((src) => new RegExp(src).test(location.pathname), { timeout: 15000 }, re.source);

async function openCatalogFromDashboard(page) {
    if (!(await page.evaluate(() => location.pathname === '/dashboard'))) {
        await page.evaluate(() => { const a = document.querySelector('nav a[href="/dashboard"]'); if (a) a.click(); });
        await waitPath(page, /^\/dashboard$/);
        await sleep(800);
    }
    // Ученик пролистал дашборд вниз и идёт в «Игры» — ссылкой в самом дашборде
    // (есть, пока история пуста) или пунктом навбара (на телефоне — в меню ☰).
    const dashScroll = await page.evaluate(() => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        return Math.round(window.scrollY);
    });
    await sleep(300);
    const visible = (sel) => page.evaluate((q) => {
        const a = [...document.querySelectorAll(q)].find((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
        if (!a) return null;
        const rc = a.getBoundingClientRect();
        return rc.top >= 0 && rc.bottom <= innerHeight ? { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 } : null;
    }, sel);
    let where = await visible('main a[href="/games"]') || await visible('nav a[href="/games"]');
    if (!where) {
        await page.click('nav button[aria-expanded]:not([data-testid="profile-menu-button"])');
        await sleep(400);
        where = await visible('nav a[href="/games"]');
    }
    if (!where) throw new Error('с дашборда не видно ссылки «Игры»');
    await page.mouse.click(where.x, where.y);
    await waitPath(page, /^\/games$/);
    await page.waitForSelector('[data-game-card]', { timeout: 15000 });
    await sleep(1200);
    return { dashScroll, catalogScroll: await page.evaluate(() => window.scrollY) };
}

/** Самая нижняя подходящая карточка: прокрутить её в середину экрана, нажать мышью. */
async function launchLowCard(page, onlyId = null) {
    const pick = await page.evaluate((ids) => {
        const cards = [...document.querySelectorAll('[data-game-card]')].filter((c) => ids.includes(c.dataset.gameCard));
        const card = cards[cards.length - 1];
        if (!card) return null;
        const docTop = card.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({ top: Math.max(0, docTop - innerHeight / 2), behavior: 'instant' });
        const rc = card.getBoundingClientRect();
        return { id: card.dataset.gameCard, top: rc.top, x: rc.left + 20, y: rc.top + 20, scrollY: window.scrollY };
    }, onlyId ? [onlyId] : [...WITH_BACK]);
    if (!pick) throw new Error('нет подходящей карточки');
    await sleep(200);
    await page.mouse.click(pick.x, pick.y);
    await waitPath(page, new RegExp(`^/games/${pick.id}`));
    await sleep(900);
    return pick;
}

async function catalogState(page, id) {
    return page.evaluate((gid) => {
        const card = document.querySelector(`[data-game-card="${gid}"]`);
        const active = [...document.querySelectorAll('button')].find((b) => /border-indigo-300/.test(b.className) && /Школьник|Студент|Продвинутый/.test(b.textContent));
        return {
            top: card ? Math.round(card.getBoundingClientRect().top) : null,
            focused: document.activeElement === card,
            level: active ? active.textContent.trim() : null,
            showAll: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Показать под уровень'),
            cards: document.querySelectorAll('[data-game-card]').length,
            scrollY: Math.round(window.scrollY),
        };
    }, id);
}

async function catalog(width, height, theme) {
    const tag = `${width}-${theme}`;
    const browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    const issues = watch(page);
    try {
        await login(page, USERS.alice);
        // C1
        const c1 = await openCatalogFromDashboard(page);
        r.ok(`${tag} C1 с прокрученного дашборда каталог открывается сверху`, c1.dashScroll > 0 && c1.catalogScroll === 0, JSON.stringify(c1));
        await shot(page, `${tag}-c1-top`);

        // C2 — фильтр уровня, затем «Ко всем играм».
        await page.evaluate(() => {
            const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Школьник'));
            if (b) b.click();
        });
        await sleep(600);
        const before = await catalogState(page, '');
        const pick = await launchLowCard(page);
        const backBtn = await page.evaluate(() => {
            const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Ко всем играм'));
            if (b) b.click();
            return !!b;
        });
        if (!backBtn) throw new Error(`на странице ${pick.id} нет «Ко всем играм»`);
        await waitPath(page, /^\/games$/);
        await sleep(3000);   // каталог догрузился, выравнивание закончилось — позиция должна устоять
        const c2 = await catalogState(page, pick.id);
        r.ok(`${tag} C2 «Ко всем играм»: уровень «Школьник», карточка «${pick.id}» на месте, фокус на ней`,
            c2.level === 'Школьник' && !c2.showAll && c2.cards === before.cards && Math.abs(c2.top - Math.round(pick.top)) <= 4 && c2.focused,
            `было top ${Math.round(pick.top)}, стало ${JSON.stringify(c2)}`);
        await shot(page, `${tag}-c2-return`);

        // C3 — «Показать все игры», карточка, «Назад» браузера.
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.evaluate(() => {
            const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Показать все игры');
            if (b) b.click();
        });
        await sleep(500);
        const allCount = (await catalogState(page, '')).cards;
        const pick3 = await launchLowCard(page);
        await page.goBack();
        await waitPath(page, /^\/games$/);
        await sleep(3000);
        const c3 = await catalogState(page, pick3.id);
        r.ok(`${tag} C3 «Назад» браузера: «Показать все» включено, карточка «${pick3.id}» на месте`,
            c3.showAll && c3.cards === allCount && Math.abs(c3.top - Math.round(pick3.top)) <= 4,
            `было top ${Math.round(pick3.top)} (всего ${allCount}), стало ${JSON.stringify(c3)}`);

        // C4 — снова с дашборда: сверху.
        const c4 = await openCatalogFromDashboard(page);
        r.ok(`${tag} C4 повторный вход с дашборда — снова сверху`, c4.catalogScroll === 0, JSON.stringify(c4));

        // C5 — та же игра, что только что выбирали в каталоге (pick), но вход
        // не из каталога: a) по прямому адресу (полная загрузка); b) SPA-переходом
        // без каталога (pushState + popstate, как ссылка из дашборда/задания).
        // В обоих случаях «Ко всем играм» — каталог сверху, без фокуса на карточке.
        const backToCatalog = async () => {
            await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.textContent.includes('Ко всем играм')), { timeout: 15000 });
            await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Ко всем играм')).click());
            await waitPath(page, /^\/games$/);
            await sleep(2500);
            return page.evaluate((gid) => ({
                scrollY: Math.round(window.scrollY),
                focused: document.activeElement === document.querySelector(`[data-game-card="${gid}"]`),
            }), pick.id);
        };
        // Сначала убедиться, что для pick есть свежий снимок «из каталога»:
        // каталог → карточка pick → «Ко всем играм» → снова к ней.
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const again = await launchLowCard(page, pick.id);
        const back0 = await backToCatalog();
        r.ok(`${tag} C5₀ из каталога в «${again.id}» и обратно — к карточке`, again.id === pick.id && back0.scrollY > 0 && back0.focused, JSON.stringify(back0));

        await page.goto(`${BASE}/games/${pick.id}`, { waitUntil: 'networkidle0' });
        const c5a = await backToCatalog();
        r.ok(`${tag} C5a прямой адрес той же игры («${pick.id}») → «Ко всем играм» — каталог сверху`, c5a.scrollY === 0 && !c5a.focused, JSON.stringify(c5a));

        // b) снова «натренировать» снимок, затем уйти на дашборд и войти в ту же игру SPA-переходом.
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await launchLowCard(page, pick.id);
        await page.evaluate(() => document.querySelector('nav a[href="/dashboard"]')?.click());
        await waitPath(page, /^\/dashboard$/);
        await sleep(600);
        await page.evaluate((gid) => {
            window.history.pushState({ usr: null, key: 'e2e-direct', idx: (window.history.state?.idx ?? 0) + 1 }, '', `/games/${gid}`);
            window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        }, pick.id);
        await waitPath(page, new RegExp(`^/games/${pick.id}`));
        const c5b = await backToCatalog();
        r.ok(`${tag} C5b та же игра SPA-переходом не из каталога → «Ко всем играм» — каталог сверху`, c5b.scrollY === 0 && !c5b.focused, JSON.stringify(c5b));
        await shot(page, `${tag}-c5-direct-top`);

        r.ok(`${tag} каталог: без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
            [...issues.errors, ...issues.csp].join(' | ').slice(0, 400));
    } catch (e) {
        r.ok(`${tag} каталог: исключение`, false, String(e).slice(0, 300));
        await shot(page, `${tag}-catalog-error`).catch(() => {});
    } finally {
        await browser.close();
    }
}

/** Видна ли рамка элемента целиком между нижним краем шапки и низом окна. */
const inView = (rc, headerBottom, h) => rc.top >= headerBottom - 0.5 && rc.bottom <= h + 0.5;

async function rain(theme) {
    const tag = `375-${theme}`;
    const browser = await launch();
    const page = await browser.newPage();
    await page.setViewport({ width: 375, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await presetStorage(page, { locale: 'ru', theme });
    const issues = watch(page);
    try {
        await login(page, USERS.alice);
        await page.goto(`${BASE}/games/rain_bracket`, { waitUntil: 'networkidle0' });
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Первый ливень'))?.click());
        await sleep(500);
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Понятно, к прогнозу'))?.click());
        await sleep(500);
        await page.waitForSelector('[data-testid="rain-coach"]');

        // W1 — зоны нажатия.
        const sizes = await page.evaluate(() => [...document.querySelectorAll('button[aria-label*="граница"]')]
            .map((b) => { const rc = b.getBoundingClientRect(); return [Math.round(rc.width), Math.round(rc.height)]; }));
        const small = sizes.filter(([w, h]) => w < 44 || h < 44);
        r.ok(`${tag} W1 кнопки границ не меньше 44×44 (${sizes.length} шт.)`, sizes.length >= 16 && small.length === 0, JSON.stringify(small.slice(0, 4)));

        // W2 — подписи замеров.
        const labels = await page.evaluate(() => {
            const lum = (c) => {
                const m = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => v / 255)
                    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
                return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
            };
            const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
            const chart = document.querySelector('[data-testid="rain-chart"]');
            const cardBg = getComputedStyle(chart.closest('.card-soft')).backgroundColor;
            const texts = [...chart.querySelectorAll('text')].filter((t) => /\d/.test(t.textContent));
            const boxes = texts.map((t) => ({ t: t.textContent.trim(), rc: t.getBoundingClientRect(), fill: getComputedStyle(t).fill }));
            const tiny = boxes.filter((b) => b.rc.height < 11).map((b) => `${b.t}:${b.rc.height.toFixed(1)}`);
            const overlaps = [];
            for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
                const a = boxes[i].rc; const b = boxes[j].rc;
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps.push(`${boxes[i].t}×${boxes[j].t}`);
            }
            const coach = boxes.filter((b) => /мм\/ч/.test(b.t));
            const lowContrast = boxes.filter((b) => contrast(b.fill, cardBg) < 4.5).map((b) => `${b.t}:${contrast(b.fill, cardBg).toFixed(2)}`);
            const piece = [...document.querySelectorAll('[role="group"] > div')].find((d) => /замеры/.test(d.textContent));
            const pieceSize = piece ? parseFloat(getComputedStyle(piece).fontSize) : 0;
            const pieceContrast = piece ? contrast(getComputedStyle(piece).color, getComputedStyle(piece.closest('.card-soft')).backgroundColor) : 0;
            return { n: boxes.length, coach: coach.map((b) => `${b.t}:${b.rc.height.toFixed(1)}`), tiny, overlaps, lowContrast, pieceSize, pieceContrast: +pieceContrast.toFixed(2) };
        });
        r.ok(`${tag} W2 подписи на графике ≥ 11 px, не налезают, контраст ≥ 4.5; «замеры» над кусками ≥ 12 px`,
            labels.coach.length === 2 && labels.tiny.length === 0 && labels.overlaps.length === 0 && labels.lowContrast.length === 0
            && labels.pieceSize >= 12 && labels.pieceContrast >= 4.5, JSON.stringify(labels));
        await page.evaluate(() => document.querySelector('[data-testid="rain-chart"]').scrollIntoView({ block: 'center' }));
        await shot(page, `${tag}-w2-chart`);

        // W3 — ‹ дважды (20 → 2 → 0), настоящими касаниями по видимой кнопке.
        const tapDown = async () => {
            const pt = await page.evaluate(() => {
                const b = document.querySelector('button[aria-label="0–2 ч: верхняя граница ниже"]');
                const rc = b.getBoundingClientRect();
                if (rc.top < 64 || rc.bottom > innerHeight) b.scrollIntoView({ block: 'center' });
                const r2 = b.getBoundingClientRect();
                return { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 };
            });
            await page.touchscreen.tap(pt.x, pt.y);
            await sleep(400);
        };
        await tapDown();
        await tapDown();
        const w3 = await page.evaluate(() => {
            const header = document.querySelector('nav') || document.querySelector('header');
            const hb = header ? header.getBoundingClientRect().bottom : 64;
            const coach = document.querySelector('[data-testid="rain-coach"]');
            const up = document.querySelector('button[aria-label="0–2 ч: верхняя граница выше"]');
            const c = coach.getBoundingClientRect(); const u = up.getBoundingClientRect();
            const hit = document.elementFromPoint(u.left + u.width / 2, u.top + u.height / 2);
            return {
                step: coach.dataset.step, hb: Math.round(hb), h: innerHeight,
                coach: [Math.round(c.top), Math.round(c.bottom)], up: [Math.round(u.top), Math.round(u.bottom)],
                upHit: !!hit && up.contains(hit), text: coach.textContent.slice(0, 60),
                sameGroup: coach.closest('[role="group"]') === up.closest('[role="group"]'),
            };
        });
        r.ok(`${tag} W3 верх 0: «ниже замера» рядом с › — обе видны под шапкой без прокрутки`,
            w3.step === 'below' && /Сверху 0 — ниже замера/.test(w3.text) && w3.sameGroup
            && inView({ top: w3.coach[0], bottom: w3.coach[1] }, w3.hb, w3.h) && inView({ top: w3.up[0], bottom: w3.up[1] }, w3.hb, w3.h) && w3.upHit,
            JSON.stringify(w3));
        await shot(page, `${tag}-w3-below`);

        // W4 — › по видимой кнопке без прокрутки → «Пересчитано».
        const up = await page.evaluate(() => {
            const rc = document.querySelector('button[aria-label="0–2 ч: верхняя граница выше"]').getBoundingClientRect();
            return { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 };
        });
        await page.touchscreen.tap(up.x, up.y);
        await sleep(500);
        const w4 = await page.evaluate(() => {
            const coach = document.querySelector('[data-testid="rain-coach"]');
            const rc = coach.getBoundingClientRect();
            return { step: coach.dataset.step, top: Math.round(rc.top), bottom: Math.round(rc.bottom), h: innerHeight };
        });
        r.ok(`${tag} W4 › → 2: «Пересчитано», подсказка на экране`, w4.step === 'done' && w4.top >= 63 && w4.top < w4.h, JSON.stringify(w4));
        await shot(page, `${tag}-w4-done`);
        r.ok(`${tag} вилка: без ошибок JS и нарушений CSP`, !issues.errors.length && !issues.csp.length,
            [...issues.errors, ...issues.csp].join(' | ').slice(0, 400));
    } catch (e) {
        r.ok(`${tag} вилка: исключение`, false, String(e).slice(0, 300));
        await shot(page, `${tag}-rain-error`).catch(() => {});
    } finally {
        await browser.close();
    }
}

(async () => {
    const only = process.env.ONLY || 'catalog,rain';
    if (only.includes('catalog')) {
        for (const [w, h] of [[375, 740], [1280, 900]]) for (const theme of ['light', 'dark']) await catalog(w, h, theme);
    }
    if (only.includes('rain')) for (const theme of ['light', 'dark']) await rain(theme);
    r.finish();
    console.log(`скриншоты: ${OUT}`);
})();
