// Качество движения Чубзика: покадровые замеры (motion-probe.cjs).
//
//  MM-L*  лендинг: медленно вниз и вверх, быстрые рывки со сменой направления,
//         мгновенные скачки (End/Home), колебание на границе секций, ресайз,
//         возврат из шапки к hero у верха страницы
//  MM-R*  маршруты: лендинг → вход → дашборд, назад/вперёд, выход → лендинг
//  MM-D*  дашборд: приветствие ↔ шапка медленно и быстро, точность посадки
//  MM-P*  производительность: интервалы кадров, длинные задачи, CLS
//
// Сводки по сценариям — OUT_DIR/mascot-motion-<ширина>.json. Режим только
// замера (без проверок, для базовой линии): MOTION_REPORT_ONLY=1.
// Запись экрана для GIF: MOTION_RECORD=<каталог>.
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, presetStorage, login, reporter } = require('./lib.cjs');
const { installRecorder, startRec, stopRec, summarize, startScreencast } = require('./motion-probe.cjs');

const REPORT_ONLY = process.env.MOTION_REPORT_ONLY === '1';
const RECORD = process.env.MOTION_RECORD || '';
const WIDTHS = (process.env.MOTION_WIDTHS || '1440,768,375').split(',').map(Number);
const r = reporter('mascot-motion');
const ok = (id, cond, info) => (REPORT_ONLY ? r.note(id, info) : r.ok(id, cond, info));

const H = { 1440: 900, 768: 1024, 375: 740 };

async function newPage(browser, width, { reduced = false } = {}) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: H[width] ?? 900 });
    if (reduced) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await presetStorage(page, { locale: 'ru', theme: 'light', consent: 'reject' });
    await installRecorder(page);
    return page;
}

/** Прокрутка по точкам [[мс, y]] в странице; ждём успокоения после. */
async function run(page, points, { settle = 1200, overlap = true } = {}) {
    await startRec(page, { overlap });
    await page.evaluate((p) => window.__scrollScript(p), points);
    await sleep(settle);
    return stopRec(page);
}

const docMax = (page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

/** Положение прокрутки, при котором слой меняет якорь (по медленному проходу). */
function switchPoints(rec) {
    const pts = [];
    for (let i = 1; i < rec.frames.length; i++) {
        const a = rec.frames[i - 1]; const b = rec.frames[i];
        if (a.a !== b.a && a.path === b.path) pts.push({ y: Math.round(b.sy), from: a.a, to: b.a });
    }
    return pts;
}

const results = {};
function keep(width, name, s) {
    results[width] = results[width] || {};
    results[width][name] = s;
    const brief = `jumps=${s.jumps} teleports=${s.teleports} speedMax=${s.speedMax} driftMax=${s.driftMax} switches=${s.switches} flips=${s.flips} sizeJumps=${s.sizeJumps} formSwitches=${s.formSwitches} longFlights=${s.longFlights} overlap=${s.overlapFrames} (max ${s.overlapMax} ${s.overlapWhat}) settleMax=${s.settleMax} finalErr=${s.finalErr} frames p50/p95/max=${s.frameP50}/${s.frameP95}/${s.frameMax} dropped=${s.dropped} longTasks=${s.longTasks} cls=${s.cls.toFixed(4)}`;
    console.log(`[${width}] ${name}: ${brief}`);
    if (s.examples.length) console.log(`   jumps: ${JSON.stringify(s.examples)}`);
    return s;
}

async function landing(browser, width) {
    const page = await newPage(browser, width);
    const vh = H[width] ?? 900;
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(1500);
    const max = await docMax(page);

    // Медленно вниз и вверх (~700 px/с).
    const slowMs = Math.round(max / 0.7);
    const slow = await run(page, [[0, 0], [slowMs, max], [slowMs + 800, max], [slowMs * 2 + 800, 0]], { settle: 1500 });
    const sSlow = keep(width, 'L-slow', summarize(slow, { vh }));
    ok(`MM-L1-${width} медленно: без рывков и прыжков`, sSlow.jumps === 0 && sSlow.teleports === 0, `jumps=${sSlow.jumps} teleports=${sSlow.teleports}`);
    ok(`MM-L2-${width} медленно: якорь не мечется`, sSlow.flips === 0, `flips=${sSlow.flips}`);
    ok(`MM-L3-${width} на якоре в контенте Чубзик едет вместе со страницей (≤ 1.5 px)`, sSlow.driftMax <= 1.5, `driftMax=${sSlow.driftMax}`);
    ok(`MM-L4-${width} не закрывает текст и кнопки (≤ 3 % кадров)`, sSlow.overlapFrames <= 0.03, `${sSlow.overlapFrames} ${sSlow.overlapWhat}`);
    ok(`MM-L5-${width} посадка точная (±1 px)`, sSlow.finalErr <= 1, `finalErr=${sSlow.finalErr}`);
    ok(`MM-L6-${width} без скачка размера`, sSlow.sizeJumps === 0, `sizeJumps=${sSlow.sizeJumps} ${JSON.stringify(sSlow.examples.filter((e) => e.sizeJump))}`);
    ok(`MM-L6b-${width} без перелётов через полэкрана`, sSlow.longFlights === 0, `longFlights=${sSlow.longFlights}`);
    // Производительность — отдельным проходом без замера перекрытий (он сам тормозит кадр).
    const perf = await run(page, [[0, 0], [slowMs, max], [slowMs + 800, max], [slowMs * 2 + 800, 0]], { settle: 1200, overlap: false });
    const sPerf = keep(width, 'P-landing', summarize(perf, { vh }));
    ok(`MM-P1-${width} лендинг: без длинных задач и пропусков кадров`, sPerf.longTasks === 0 && sPerf.dropped <= 2, `longTasks=${sPerf.longTasks} (max ${sPerf.longTaskMax} мс) dropped=${sPerf.dropped} p95=${sPerf.frameP95}`);

    // Быстрые рывки со сменой направления (~3500 px/с).
    const fast = await run(page, [
        [0, 0], [Math.round(max / 3.5), max], [Math.round(max / 3.5) + 150, max],
        [Math.round(max / 3.5) + 150 + Math.round(max / 7), max / 2], [Math.round(max / 3.5) + 300 + Math.round(max / 7), max / 2 + 300],
        [Math.round(max / 3.5) + 450 + Math.round(max / 7), max / 4], [Math.round(max / 3.5) + 700 + Math.round(max / 7), 0],
    ], { settle: 1500 });
    const sFast = keep(width, 'L-fast', summarize(fast, { vh }));
    ok(`MM-L7-${width} быстро: без телепортов`, sFast.teleports === 0, `teleports=${sFast.teleports}`);
    ok(`MM-L7b-${width} быстро: без перелётов через полэкрана`, sFast.longFlights === 0, `longFlights=${sFast.longFlights}`);
    ok(`MM-L8-${width} быстро: без рывков`, sFast.jumps === 0, `jumps=${sFast.jumps} ${JSON.stringify(sFast.examples)}`);
    ok(`MM-L9-${width} быстро: посадка точная`, sFast.finalErr <= 1, `finalErr=${sFast.finalErr}`);

    // Мгновенные скачки (клавиши End/Home, якорные ссылки).
    const jump = await run(page, [[0, 0], [100, 0], [101, max], [1400, max], [1401, 0], [1402, 0]], { settle: 1600 });
    const sJump = keep(width, 'L-jump', summarize(jump, { vh }));
    ok(`MM-L10-${width} скачок страницы: Чубзик не пересекает весь экран`, sJump.teleports === 0 && sJump.overlapFrames <= 0.05, `teleports=${sJump.teleports} overlap=${sJump.overlapFrames} ${sJump.overlapWhat}`);

    // Колебание у каждой границы смены якоря: ±90 px 6 раз (как в записи «до»).
    const points = switchPoints(slow).filter((p, i, arr) => arr.findIndex((q) => Math.abs(q.y - p.y) < 30) === i).slice(0, 6);
    let flipsTotal = 0; let switchesTotal = 0;
    for (const p of points) {
        await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, p.y - 120));
        await sleep(900);
        const seq = [[0, Math.max(0, p.y - 120)], [300, p.y]];
        for (let k = 0; k < 6; k++) seq.push([seq[seq.length - 1][0] + 260, p.y + (k % 2 ? -90 : 90)]);
        const osc = await run(page, seq, { settle: 900, overlap: false });
        const s = summarize(osc, { vh });
        flipsTotal += s.flips; switchesTotal += s.switches;
        console.log(`[${width}] L-osc @${p.y} (${p.from}→${p.to}): switches=${s.switches} flips=${s.flips} jumps=${s.jumps}`);
    }
    results[width]['L-osc'] = { boundaries: points.length, switches: switchesTotal, flips: flipsTotal };
    ok(`MM-L11-${width} у границы секций якорь не переключается туда-обратно`, flipsTotal === 0 && switchesTotal <= points.length * 2, `boundaries=${points.length} switches=${switchesTotal} flips=${flipsTotal}`);

    // Ресайз посреди перелёта.
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(1200);
    await startRec(page, { overlap: false });
    await page.evaluate((y) => window.__scrollScript([[0, 0], [250, y]]), Math.round(vh * 0.9));
    await page.setViewport({ width: Math.max(360, width - 120), height: vh });
    await sleep(300);
    await page.setViewport({ width, height: vh });
    await sleep(1500);
    const sRes = keep(width, 'L-resize', summarize(await stopRec(page), { vh }));
    ok(`MM-L12-${width} ресайз посреди движения: садится точно`, sRes.finalErr <= 1, `finalErr=${sRes.finalErr}`);

    // Окно на миг сжалось (1×1 при снимке экрана, низкое окно, поворот) и
    // вернулось: Чубзик снова у hero, без прокрутки.
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(1200);
    for (const [w, h] of [[1, 1], [width, 160], [width, vh]]) { await page.setViewport({ width: w, height: h }); await sleep(900); }
    const back = await page.evaluate(() => document.querySelector('[data-testid="mascot-journey"]').dataset.anchor);
    ok(`MM-L13-${width} после сжатия окна возвращается на место без прокрутки`, back === 'hero', `anchor=${back}`);

    // Шапка → hero у верха страницы: путь не проходит по заголовку hero,
    // логотипу и реплике (на 1440 чистого пути нет — «нырок»). Касание края
    // реплики допустимо (≤ 3 % кадров, как MM-L4), заметное перекрытие (> 25 %) — нет.
    const heroFrames = []; let heroOv = 0; let heroHeavy = 0; let heroWhat = '';
    for (const ms of [0, 120, 250, 400]) {
        await page.evaluate(() => window.scrollTo(0, 0)); await sleep(900);
        await page.evaluate(() => window.scrollTo(0, 900)); await sleep(1200);
        await startRec(page, { overlap: true });
        await page.evaluate((m) => window.__scrollScript([[0, 900], [m, 0], [m + 1, 0]]), ms);
        await sleep(1300);
        const rec = await stopRec(page);
        heroFrames.push(rec.frames.length);
        for (const f of rec.frames) {
            if (!(f.ov > 0.08)) continue;
            heroOv++; if (f.ov > 0.25) heroHeavy++;
            if (!heroWhat || f.ov > 0.25) heroWhat = `${f.ovw} (${f.ov.toFixed(2)}) ms=${ms}`;
        }
    }
    const atHero = await page.evaluate(() => document.querySelector('[data-testid="mascot-journey"]').dataset.anchor);
    const heroTotal = heroFrames.reduce((a, b) => a + b, 0);
    ok(`MM-L14-${width} шапка → hero: не закрывает заголовок, логотип и реплику`, heroHeavy === 0 && heroOv <= heroTotal * 0.03 && atHero === 'hero', `overlapFrames=${heroOv}/${heroTotal} heavy=${heroHeavy} ${heroWhat} anchor=${atHero}`);
    await page.close();
}

async function routes(browser, width) {
    const page = await newPage(browser, width);
    const vh = H[width] ?? 900;
    const stopCast = RECORD && width === 1440 ? await startScreencast(page, path.join(RECORD, 'route')) : null;
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(1200);
    await startRec(page, { overlap: true });
    // Лендинг → вход → дашборд на «медленном» устройстве: процессор ×4 и
    // задержка API 400 мс — иначе загрузка дашборда слишком коротка, чтобы
    // увидеть устаревшие координаты.
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.setRequestInterception(true);
    const delay = (req) => { if (req.url().includes('/api/')) setTimeout(() => req.continue().catch(() => {}), 400); else req.continue().catch(() => {}); };
    page.on('request', delay);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.evaluate(() => { window.__motion.on = true; });
    await sleep(900);
    await login(page, USERS.alice);
    await sleep(2500);
    const rec = await stopRec(page);
    page.off('request', delay);
    await page.setRequestInterception(false);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const s = keep(width, 'R-login', summarize(rec, { vh }));
    // Рывком считается только перелёт поперёк экрана внутри одной страницы.
    ok(`MM-R1-${width} вход → дашборд: без перелёта через экран`, s.teleports === 0, `teleports=${s.teleports} ${JSON.stringify(s.examples)}`);
    ok(`MM-R2-${width} вход → дашборд: не закрывает имя и статистику`, s.overlapFrames <= 0.03, `${s.overlapFrames} ${s.overlapWhat}`);
    ok(`MM-R3-${width} на дашборде садится к приветствию`, s.finalErr <= 1 && rec.frames.at(-1)?.a === 'welcome', `finalErr=${s.finalErr} anchor=${rec.frames.at(-1)?.a}`);
    // Устаревших координат нет: на загрузке Чубзик не висит там, где была форма входа.
    const loginBox = rec.frames.find((f) => f.path === '/login' && f.a === 'auth' && !f.h);
    const stale = loginBox ? rec.frames.filter((f) => f.path === '/dashboard' && !f.h && f.a !== 'auth'
        && Math.abs(f.x - loginBox.x) < 2 && Math.abs(f.y - loginBox.y) < 2 && f.s > 40).length : 0;
    // Проверка не пустая: кадр у формы входа должен быть.
    ok(`MM-R4-${width} без «зависания» на месте формы входа`, !!loginBox && stale === 0, `у формы: ${loginBox ? 'да' : 'нет'}; кадров на старом месте: ${stale}`);

    // Дашборд: медленно вниз и вверх (приветствие ↔ шапка).
    const d = await run(page, [[0, 0], [1200, 420], [1700, 420], [2900, 0]], { settle: 900 });
    // Производительность прокрутки — после того, как дашборд догрузился
    // (иначе в замер попадает загрузка данных, а не движение).
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 10000 }).catch(() => {});
    await sleep(800);
    const dPerf = keep(width, 'P-dashboard', summarize(await run(page, [[0, 0], [1200, 420], [1700, 420], [2900, 0]], { settle: 600, overlap: false }), { vh }));
    ok(`MM-P2-${width} дашборд: без длинных задач и пропусков кадров`, dPerf.longTasks === 0 && dPerf.dropped <= 2, `longTasks=${dPerf.longTasks} dropped=${dPerf.dropped} p95=${dPerf.frameP95}`);
    const sd = keep(width, 'D-slow', summarize(d, { vh }));
    ok(`MM-D1-${width} дашборд: непрерывно, без рывков`, sd.jumps === 0 && sd.teleports === 0, `jumps=${sd.jumps} ${JSON.stringify(sd.examples)}`);
    ok(`MM-D2-${width} дашборд: без скачка размера и формы`, sd.sizeJumps === 0, `sizeJumps=${sd.sizeJumps} formSwitches=${sd.formSwitches}`);
    ok(`MM-D3-${width} дашборд: не закрывает имя, статистику, навигацию`, sd.overlapFrames <= 0.03, `${sd.overlapFrames} ${sd.overlapWhat}`);
    // Связь с прокруткой: в покое на любой точке — ровно на пути (±1 px).
    const lag = await page.evaluate(async () => {
        const errs = [];
        for (const y of [0, 60, 120, 200, 300, 0]) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 400));
            const l = document.querySelector('[data-testid="mascot-journey"]');
            const b = (l.querySelector('[data-mascot-box]') || l).getBoundingClientRect();
            errs.push({ y, x: Math.round(b.left), top: Math.round(b.top), s: Math.round(b.width) });
        }
        return errs;
    });
    console.log(`[${width}] D-path ${JSON.stringify(lag)}`);
    const back = lag[lag.length - 1]; const first = lag[0];
    ok(`MM-D4-${width} обратная прокрутка возвращает в то же место`, Math.abs(back.top - first.top) <= 1 && Math.abs(back.x - first.x) <= 1 && Math.abs(back.s - first.s) <= 1, JSON.stringify([first, back]));
    const dFast = await run(page, [[0, 0], [150, 500], [300, 0], [420, 380], [560, 40], [700, 600]], { settle: 900 });
    const sdf = keep(width, 'D-fast', summarize(dFast, { vh }));
    ok(`MM-D5-${width} дашборд быстро: без телепортов`, sdf.teleports === 0, `teleports=${sdf.teleports}`);

    // Назад/вперёд.
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(600);
    await startRec(page, { overlap: false });
    await page.evaluate(() => { history.pushState({}, '', '/profile/settings'); dispatchEvent(new PopStateEvent('popstate')); });
    await sleep(1200);
    await page.goBack();
    await sleep(1200);
    await page.goForward();
    await sleep(1200);
    await page.goBack();
    await sleep(1500);
    const sb = keep(width, 'R-backfwd', summarize(await stopRec(page), { vh }));
    ok(`MM-R5-${width} назад/вперёд: без перелётов через экран`, sb.teleports === 0, `teleports=${sb.teleports} ${JSON.stringify(sb.examples)}`);
    ok(`MM-R6-${width} назад/вперёд: точная посадка`, sb.finalErr <= 1, `finalErr=${sb.finalErr}`);

    // Выход → лендинг.
    await startRec(page, { overlap: false });
    await page.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.evaluate(() => { window.__motion.on = true; }).catch(() => {});
    await page.waitForFunction(() => location.pathname === '/' || location.pathname === '/login', { timeout: 10000 }).catch(() => {});
    await sleep(1500);
    const so = keep(width, 'R-logout', summarize(await stopRec(page), { vh }));
    ok(`MM-R7-${width} выход: без перелёта через экран`, so.teleports === 0, `teleports=${so.teleports}`);
    if (stopCast) await stopCast();
    await page.close();
}

async function reduced(browser, width) {
    const page = await newPage(browser, width, { reduced: true });
    const vh = H[width] ?? 900;
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    await sleep(800);
    const max = await docMax(page);
    const rec = await run(page, [[0, 0], [100, 0], [101, max / 2], [700, max / 2], [701, max], [1300, max], [1301, 0]], { settle: 500, overlap: false });
    const s = keep(width, 'M-reduced', summarize(rec, { vh }));
    // Без анимации переход мгновенный: ни одного промежуточного кадра.
    // Считаются только кадры, где Чубзик на экране: кадр сразу после скачка
    // страницы, когда он ещё у прежнего (уже невидимого) места, — не перелёт.
    const onScreen = (f) => f.x + f.s > 0 && f.y + f.s > 0 && f.x < f.vw && f.y < f.vh;
    const off = rec.frames.filter((f) => f.tx !== undefined && !f.h && onScreen(f) && (Math.abs(f.x - f.tx) > 1 || Math.abs(f.y - f.ty) > 1));
    const inFlight = off.length;
    const detail = off.slice(0, 3).map((f) => ({ t: Math.round(f.t), sy: Math.round(f.sy), a: f.a, target: f.target, at: [Math.round(f.x), Math.round(f.y), Math.round(f.s)], to: [Math.round(f.tx), Math.round(f.ty), Math.round(f.ts)] }));
    ok(`MM-M1-${width} «уменьшить движение»: без перелётов, сразу на месте`, inFlight === 0 && s.finalErr <= 1, `промежуточных кадров: ${inFlight}, finalErr=${s.finalErr} ${inFlight ? JSON.stringify(detail) : ''}`);
    await page.close();
}

(async () => {
    const browser = await launch();
    try {
        for (const w of WIDTHS) {
            await landing(browser, w);
            await routes(browser, w);
            if (w === 1440) await reduced(browser, w);
        }
    } catch (e) {
        r.ok('MM-crash', false, String(e && e.stack || e));
    } finally {
        await browser.close();
        fs.writeFileSync(path.join(OUT, `mascot-motion-${process.env.MOTION_TAG || 'run'}.json`), JSON.stringify(results, null, 2));
        r.finish();
    }
})();
