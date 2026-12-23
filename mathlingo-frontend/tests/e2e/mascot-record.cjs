/**
 * Записи движения Чубзика для визуальной проверки (CDP screencast).
 *
 *   node mascot-record.cjs [сценарий,…]
 *
 * Каждый сценарий пишет кадры JPEG и times.txt (время кадра от браузера) в
 * $RECORD_DIR/<сценарий>/ (по умолчанию output/chubzik-motion/frames). Кадры
 * приходят только при изменении картинки — собирать GIF нужно по времени,
 * а не по порядку: frames-to-gif.py (Pillow) пересчитывает их на ровную
 * сетку 40 мс.
 *
 * Сценарии повторяют моменты исходной записи chubzik-motion-before.gif:
 * скачки страницы, граница «возможности ↔ шапка», вход → дашборд, — и
 * добавляют дашборд, реакции в демо и узкий экран.
 */
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, presetStorage, login } = require('./lib.cjs');
const { startScreencast } = require('./motion-probe.cjs');

const DIR = process.env.RECORD_DIR || path.join(OUT, 'chubzik-motion', 'frames');

/** Плавная прокрутка по точкам [мс, y] (линейно между точками) — в браузере. */
async function scrollPath(page, points) {
    await page.evaluate((pts) => new Promise((done) => {
        const t0 = performance.now();
        const tick = () => {
            const t = performance.now() - t0;
            let y = pts[pts.length - 1][1];
            for (let i = 1; i < pts.length; i++) {
                if (t <= pts[i][0]) {
                    const [a, ya] = pts[i - 1]; const [b, yb] = pts[i];
                    y = b === a ? yb : ya + (yb - ya) * (t - a) / (b - a);
                    break;
                }
            }
            window.scrollTo(0, y);
            if (t < pts[pts.length - 1][0]) requestAnimationFrame(tick); else done();
        };
        tick();
    }), points);
}

async function newPage(browser, width, height) {
    const page = await browser.newPage();
    await page.setViewport({ width, height });
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    return page;
}

const maxScroll = (page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

/** Прокрутка, при которой Чубзик уходит из «возможностей» в шапку. */
async function boundaryY(page) {
    const max = await maxScroll(page);
    let prev = null;
    for (let y = 0; y <= max; y += 12) {
        await page.evaluate((y) => window.scrollTo(0, y), y);
        await sleep(60);
        const a = await page.evaluate(() => document.querySelector('[data-testid="mascot-journey"]').dataset.anchor);
        if (prev === 'features' && a === 'header') return y;
        prev = a;
    }
    return Math.round(max * 0.6);
}

const SCENARIOS = {
    // Медленно вниз по всему лендингу и обратно (~700 px/с).
    async 'landing-journey'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
        await sleep(1500);
        const max = await maxScroll(page);
        const d = Math.round(max / 0.7);
        return { page, run: () => scrollPath(page, [[0, 0], [d, max], [d + 1500, max], [2 * d + 1500, 0], [2 * d + 3000, 0]]) };
    },
    async 'landing-journey-375'(browser) { return SCENARIOS['landing-journey'](browser, 375, 740); },
    // Быстрые рывки со сменой направления и мгновенные скачки (End / Home).
    async 'landing-rapid'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
        await sleep(1500);
        const max = await maxScroll(page);
        const f = Math.round(max / 3.5);
        return {
            page,
            run: async () => {
                await scrollPath(page, [[0, 0], [f, max], [f + 300, max], [f + 300 + f / 2, max / 2], [f + 600 + f / 2, max / 2 + 300], [f + 900 + f / 2, max / 4], [f + 1200 + f / 2, 0], [f + 2200 + f / 2, 0]]);
                for (const y of [max, 0, max / 2, 0]) { await page.evaluate((y) => window.scrollTo(0, y), y); await sleep(1300); }
            },
        };
    },
    // Колебание прокрутки ±90 px у границы «возможности ↔ шапка».
    async 'landing-boundary'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
        await sleep(1200);
        const y0 = await boundaryY(page);
        await page.evaluate((y) => window.scrollTo(0, y), y0 - 200);
        await sleep(1500);
        const pts = [[0, y0 - 200]]; let t = 0;
        for (let i = 0; i < 6; i++) { t += 350; pts.push([t, y0 + 90]); t += 350; pts.push([t, y0 - 90]); }
        pts.push([t + 1500, y0 - 90]);
        return { page, run: () => scrollPath(page, pts) };
    },
    // Лендинг → вход → дашборд, медленное устройство (процессор ×4, API +400 мс).
    async 'login-dashboard'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
        await sleep(1500);
        return {
            page,
            run: async () => {
                const cdp = await page.createCDPSession();
                await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
                await page.setRequestInterception(true);
                const delay = (req) => { if (req.url().includes('/api/')) setTimeout(() => req.continue().catch(() => {}), 400); else req.continue().catch(() => {}); };
                page.on('request', delay);
                await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }).catch(() => {});
                await sleep(1500);
                await login(page, USERS.alice);
                await sleep(3000);
                page.off('request', delay);
                await page.setRequestInterception(false);
                await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
            },
        };
    },
    // Дашборд: приветствие ↔ шапка — медленно вниз, обратно, быстрые рывки.
    async 'dashboard-header'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
        await login(page, USERS.alice);
        await sleep(2500);
        return {
            page,
            run: () => scrollPath(page, [[0, 0], [600, 0], [2000, 300], [2800, 300], [4200, 0], [5000, 0], [5300, 300], [5600, 0], [5900, 300], [6200, 0], [7500, 0]]),
        };
    },
    // Приветствие: взмах при прилёте в hero и к форме входа.
    async greeting(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto('about:blank');
        return {
            page,
            run: async () => {
                await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
                await sleep(4500);
                await page.goto(BASE + '/login', { waitUntil: 'networkidle0' });
                await sleep(4500);
            },
        };
    },
    // Демо: неверный ответ, подсказка, верный ответ (думает, идея, праздник).
    async 'demo-reactions'(browser, w = 1440, h = 900) {
        const page = await newPage(browser, w, h);
        await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
        await sleep(1200);
        await page.evaluate(() => document.querySelector('[data-mascot-anchor="demo"]').scrollIntoView({ block: 'center' }));
        await sleep(1500);
        return {
            page,
            run: async () => {
                await sleep(800);
                await page.type('[data-testid="hint-demo-input"]', '7');
                await page.click('[data-testid="hint-demo-check"]');
                await sleep(2200);
                await page.click('[data-testid="hint-demo-hint"]');
                await sleep(2500);
                await page.click('[data-testid="hint-demo-input"]', { clickCount: 3 });
                await page.type('[data-testid="hint-demo-input"]', '5');
                await page.click('[data-testid="hint-demo-check"]');
                await sleep(3000);
            },
        };
    },
};

(async () => {
    const names = (process.argv[2] || Object.keys(SCENARIOS).join(',')).split(',');
    const browser = await launch();
    try {
        for (const name of names) {
            const make = SCENARIOS[name];
            if (!make) { console.log(`нет сценария ${name}`); continue; }
            const dir = path.join(DIR, name);
            fs.rmSync(dir, { recursive: true, force: true });
            const { page, run } = await make(browser);
            const stop = await startScreencast(page, dir);
            await sleep(500);
            await run();
            await sleep(800);
            const n = await stop();
            console.log(`${name}: ${n} кадров → ${dir}`);
            await page.close();
        }
    } finally {
        await browser.close();
    }
})();
