// Покадровый замер движения Чубзика (mascot-motion.cjs и ручные замеры).
//
// В страницу ставится самописец: на каждый кадр (requestAnimationFrame, чтение
// после отрисовки через MessageChannel) — положение и размер слоя Чубзика,
// якорь, форма, прокрутка, а по желанию — пересечение с текстом. Сценарии
// прокрутки идут тоже в странице, по часам кадров: одинаково на любом железе.
//
// Метрики (summarize):
//  • speed: скорость центра Чубзика на экране, px/мс (p95, max);
//  • jumps: кадр, где смещение много больше, чем позволяет скорость соседних
//    кадров (учитывается dt и движение страницы под якорем) — «рывок»;
//  • teleports: смещение > ¼ высоты окна за кадр — «прыжок»;
//  • drift: насколько Чубзик на якоре в контенте отстаёт от прокрутки, px;
//  • switches: смены якоря; flips: смены туда-обратно быстрее 400 мс;
//  • sizeJumps: скачок размера > 15 % за кадр;
//  • overlapFrames: доля кадров, где Чубзик закрывает текст и кнопки;
//  • frames: интервалы кадров (p50/p95/max), пропущенные кадры;
//  • settle: время от смены якоря до посадки (±1 px).

/** Ставит самописец до загрузки страницы. */
async function installRecorder(page) {
    await page.evaluateOnNewDocument(() => {
        const rec = { on: false, overlap: false, frames: [], longTasks: [], cls: 0 };
        window.__motion = rec;
        try {
            new PerformanceObserver((l) => { for (const e of l.getEntries()) rec.longTasks.push({ t: e.startTime, d: e.duration }); })
                .observe({ type: 'longtask', buffered: true });
            new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) rec.cls += e.value; })
                .observe({ type: 'layout-shift', buffered: true });
        } catch { /* нет PerformanceObserver */ }
        const ch = new MessageChannel();
        let pendingT = 0;
        ch.port1.onmessage = () => {
            if (!rec.on) return;
            const layer = document.querySelector('[data-testid="mascot-journey"]');
            if (!layer) return;
            const cs = getComputedStyle(layer);
            // Рамка рисунка: внутренний элемент масштаба, если он есть.
            const r = (layer.querySelector('[data-mascot-box]') || layer).getBoundingClientRect();
            // Почти прозрачный (нырок, появление) — считается невидимым.
            const hidden = cs.visibility === 'hidden' || Number(cs.opacity) < 0.35 || r.width < 1;
            const f = {
                t: pendingT, sy: scrollY,
                x: r.left, y: r.top, s: r.width,
                a: layer.dataset.anchor || '', tr: layer.dataset.traveling === 'true',
                form: layer.querySelector('svg')?.dataset.form || '', z: cs.zIndex, h: hidden,
                op: Number(cs.opacity), pos: cs.position, path: location.pathname, vw: innerWidth, vh: innerHeight,
            };
            // Где якорь (цель) — для точности посадки и времени успокоения.
            // Цель: где Чубзик должен быть (у пары в конце пути — шапка).
            f.target = layer.dataset.target || f.a;
            const ae = f.target ? document.querySelector(`[data-mascot-anchor="${f.target}"]`) : null;
            if (ae) {
                const b = ae.getBoundingClientRect();
                const size = Math.min(b.width, b.height);
                f.tx = b.left + (b.width - size) / 2; f.ty = b.top + (b.height - size) / 2; f.ts = size;
            }
            if (rec.overlap && !hidden && f.s > 4 && f.op > 0.5) {
                // Средние 64 % рисунка — без прозрачных полей SVG.
                const m = f.s * 0.18;
                const box = { l: f.x + m, t: f.y + m, r: f.x + f.s - m, b: f.y + f.s - m };
                const area = (box.r - box.l) * (box.b - box.t);
                const nav = document.querySelector('nav');
                const navBottom = nav ? nav.getBoundingClientRect().bottom : 0;
                let worst = 0; let what = '';
                const test = (raw, inNav, label) => {
                    // Контент под шапкой не виден: считаем только видимую часть.
                    const e = { left: raw.left, right: raw.right, top: inNav ? raw.top : Math.max(raw.top, navBottom), bottom: raw.bottom };
                    if (raw.width < 2 || e.bottom - e.top < 2 || e.bottom < 0 || e.top > innerHeight) return;
                    // Чубзик под шапкой (слой контента) не закрывает пункты шапки.
                    if (inNav && f.z === '45') return;
                    const w = Math.min(box.r, e.right) - Math.max(box.l, e.left);
                    const h = Math.min(box.b, e.bottom) - Math.max(box.t, e.top);
                    if (w <= 0 || h <= 0) return;
                    const frac = (w * h) / Math.min(area, (e.right - e.left) * (e.bottom - e.top));
                    if (frac > worst) { worst = frac; what = label; }
                };
                // Строки текста (а не блоки-контейнеры) и элементы управления.
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                const range = document.createRange();
                for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                    const txt = n.nodeValue.trim();
                    if (!txt) continue;
                    const pe = n.parentElement;
                    if (!pe || pe.closest('[data-testid="mascot-journey"],[data-mascot-anchor],script,style,[aria-hidden="true"],.sr-only')) continue;
                    // Визуально скрытый текст (sr-only на узком экране): предок шириной ≤ 1 px.
                    let tiny = false;
                    for (let q = pe, i = 0; q && i < 5; q = q.parentElement, i++) { const w = q.getBoundingClientRect().width; if (w <= 1.5) { tiny = true; break; } }
                    if (tiny) continue;
                    range.selectNodeContents(n);
                    const inNav = !!pe.closest('nav');
                    for (const rr of range.getClientRects()) test(rr, inNav, 'text:' + txt.slice(0, 24));
                }
                for (const el of document.querySelectorAll('button,input,select,textarea,[data-testid="stat-card"]')) {
                    if (el.closest('[data-testid="mascot-journey"]') || el.querySelector('[data-mascot-anchor]')) continue;
                    test(el.getBoundingClientRect(), !!el.closest('nav'), el.tagName.toLowerCase() + ':' + (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 24));
                }
                f.ov = worst; f.ovw = what;
            }
            rec.frames.push(f);
        };
        const loop = (t) => { pendingT = t; if (rec.on) ch.port2.postMessage(0); requestAnimationFrame(loop); };
        requestAnimationFrame(loop);

        /** Прокрутка по сценарию: [[мс, y], …] — линейно между точками, по часам кадров. */
        window.__scrollScript = (points) => new Promise((resolve) => {
            const t0 = performance.now();
            const step = (now) => {
                const t = now - t0;
                let i = 0;
                while (i < points.length - 1 && points[i + 1][0] <= t) i++;
                if (i >= points.length - 1) { window.scrollTo(0, points[points.length - 1][1]); resolve(); return; }
                const [ta, ya] = points[i]; const [tb, yb] = points[i + 1];
                const k = tb === ta ? 1 : (t - ta) / (tb - ta);
                window.scrollTo(0, ya + (yb - ya) * k);
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        });
    });
}

async function startRec(page, { overlap = false } = {}) {
    await page.evaluate((overlap) => { Object.assign(window.__motion, { on: true, overlap, frames: [], longTasks: [] }); }, overlap);
}
async function stopRec(page) {
    return page.evaluate(() => { const m = window.__motion; m.on = false; return { frames: m.frames, longTasks: m.longTasks, cls: m.cls }; });
}

const pct = (arr, p) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
};

/**
 * Сводка по записанным кадрам. vh — высота окна (для «прыжка»), headerTop —
 * якоря, которые не движутся с контентом (шапка).
 */
function summarize(rec, { vh = 900 } = {}) {
    const fr = rec.frames;
    const out = {
        n: fr.length, speedP95: 0, speedMax: 0, jumps: 0, teleports: 0, driftMax: 0, driftP95: 0,
        switches: 0, flips: 0, sizeJumps: 0, overlapFrames: 0, overlapMax: 0, overlapWhat: '',
        frameP50: 0, frameP95: 0, frameMax: 0, dropped: 0, longTasks: rec.longTasks.length,
        longTaskMax: Math.max(0, ...rec.longTasks.map((l) => l.d)), cls: rec.cls, settleMax: 0, finalErr: NaN,
        formSwitches: 0, longFlights: 0, examples: [],
    };
    const dts = []; const speeds = []; const drifts = []; const sizeSteps = [];
    let lastSwitch = null; let prevAnchor = null; let switchT = null; let settled = true; let transit = null;
    for (let i = 1; i < fr.length; i++) {
        const a = fr[i - 1]; const b = fr[i];
        const dt = b.t - a.t;
        if (dt <= 0) continue;
        dts.push(dt);
        if (a.path !== b.path) continue;
        if (b.a !== a.a) {
            out.switches++;
            if (lastSwitch && b.t - lastSwitch.t < 400 && b.a === lastSwitch.from) out.flips++;
            lastSwitch = { t: b.t, from: a.a };
            switchT = b.t; settled = false;
            transit = { y0: b.y, sy0: b.sy, hidden: false };
        }
        if (transit && (b.h || b.op < 0.5)) transit.hidden = true;
        if (b.form !== a.form) out.formSwitches++;
        if (a.h || b.h) continue;
        const ca = { x: a.x + a.s / 2, y: a.y + a.s / 2 }; const cb = { x: b.x + b.s / 2, y: b.y + b.s / 2 };
        const d = Math.hypot(cb.x - ca.x, cb.y - ca.y);
        const sp = d / dt;
        speeds.push(sp);
        // Ожидаемое смещение: скорость прошлых кадров + движение страницы +
        // сдвиг самой цели (перенос строк при ресайзе).
        const prev = speeds.slice(-4, -1);
        const scrollD = Math.abs(b.sy - a.sy);
        const targetD = a.tx !== undefined && b.tx !== undefined && a.target === b.target ? Math.hypot(b.tx - a.tx, b.ty - a.ty) : 0;
        const expected = (prev.length ? Math.max(...prev) : 0) * dt * 2.5 + scrollD + targetD + 12;
        if (d > expected && d > 24) { out.jumps++; if (out.examples.length < 8) out.examples.push({ t: Math.round(b.t), d: Math.round(d), from: a.a, to: b.a, expected: Math.round(expected) }); }
        // «Прыжок» — большой сдвиг и относительно окна, и относительно
        // страницы (сидя в контенте, Чубзик законно едет вместе с ней).
        const docD = Math.hypot(cb.x - ca.x, (cb.y + b.sy) - (ca.y + a.sy));
        if (Math.min(d, docD) > vh / 4) { out.teleports++; if (out.examples.length < 8) out.examples.push({ teleport: true, t: Math.round(b.t), d: Math.round(Math.min(d, docD)), from: a.a, to: b.a }); }
        // Скачок размера, не вызванный прокруткой (пара «приветствие ↔ шапка»
        // меняет размер вместе с прокруткой — это не скачок).
        // Как и рывок — относительно предыдущих кадров: плавное, но быстрое
        // изменение размера в перелёте скачком не считается.
        // Скорость (px/мс), а не шаг: пропущенный кадр не удваивает «скачок»;
        // допуск 6 px — плавный старт пружины (∝ t³) быстро набирает шаг.
        const ds = Math.abs(b.s - a.s);
        const sizeRate = dt > 0 ? ds / dt : 0;
        const prevRates = sizeSteps.slice(-3);
        sizeSteps.push(sizeRate);
        if (a.s > 0 && ds / a.s > 0.15 && ds > (prevRates.length ? Math.max(...prevRates) : 0) * dt * 2.5 + 6 && scrollD < 1) { out.sizeJumps++; if (out.examples.length < 8) out.examples.push({ sizeJump: true, t: Math.round(b.t), from: Math.round(a.s), to: Math.round(b.s), anchor: b.a, target: b.target, op: b.op }); }
        // Отставание от якоря в контенте: Чубзик сидит (не летит) — должен
        // двигаться ровно с якорем.
        if (b.a === a.a && b.target === b.a && !b.tr && b.op >= 0.99 && b.tx !== undefined && b.z === '45' && settled) {
            const dr = Math.hypot(b.x - b.tx, b.y - b.ty);
            drifts.push(dr);
        }
        if (!settled && b.tx !== undefined && Math.abs(b.x - b.tx) <= 1 && Math.abs(b.y - b.ty) <= 1 && Math.abs(b.s - b.ts) <= 1) {
            settled = true; out.settleMax = Math.max(out.settleMax, b.t - switchT);
            // Дальний перелёт: на экране Чубзик пролетел больше половины окна
            // (без учёта скрытых кадров — это короткий вход, а не перелёт).
            if (transit && !transit.hidden && Math.min(Math.abs(b.y - transit.y0), Math.abs(b.y + b.sy - transit.y0 - transit.sy0)) > vh / 2) { out.longFlights++; if (out.examples.length < 8) out.examples.push({ longFlight: true, t: Math.round(b.t), dy: Math.round(b.y - transit.y0), to: b.a }); }
            transit = null;
        }
        if (b.ov !== undefined && b.ov > 0.08) {
            if (!(a.ov > 0.08) && out.examples.length < 8) out.examples.push({ overlap: b.ovw, t: Math.round(b.t), anchor: b.a, z: b.z, size: Math.round(b.s) });
            out.overlapFrames++;
            if (b.ov > out.overlapMax) { out.overlapMax = b.ov; out.overlapWhat = `${b.ovw} @${Math.round(b.t)}ms anchor=${b.a}`; }
        }
        prevAnchor = b.a;
    }
    void prevAnchor;
    out.speedP95 = +pct(speeds, 0.95).toFixed(3);
    out.speedMax = +Math.max(0, ...speeds).toFixed(3);
    out.driftMax = +Math.max(0, ...drifts).toFixed(2);
    out.driftP95 = +pct(drifts, 0.95).toFixed(2);
    out.frameP50 = +pct(dts, 0.5).toFixed(2);
    out.frameP95 = +pct(dts, 0.95).toFixed(2);
    out.frameMax = +Math.max(0, ...dts).toFixed(2);
    const med = pct(dts, 0.5) || 16.7;
    out.dropped = dts.filter((d) => d > med * 1.5).length;
    out.overlapFrames = fr.length ? +(out.overlapFrames / fr.length).toFixed(3) : 0;
    out.overlapMax = +out.overlapMax.toFixed(2);
    const last = fr[fr.length - 1];
    if (last && last.tx !== undefined) out.finalErr = +Math.max(Math.abs(last.x - last.tx), Math.abs(last.y - last.ty), Math.abs(last.s - last.ts)).toFixed(2);
    out.settleMax = Math.round(out.settleMax);
    return out;
}

/** Запись кадров экрана (CDP screencast) — для GIF «до/после». */
async function startScreencast(page, dir, maxWidth = 735) {
    const fs = require('node:fs');
    fs.mkdirSync(dir, { recursive: true });
    const cdp = await page.createCDPSession();
    let n = 0;
    const times = [];
    cdp.on('Page.screencastFrame', async (f) => {
        const name = `${String(n++).padStart(5, '0')}.jpg`;
        fs.writeFileSync(`${dir}/${name}`, Buffer.from(f.data, 'base64'));
        times.push(`${name} ${f.metadata.timestamp}`);
        try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch { /* закрыто */ }
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 72, maxWidth, everyNthFrame: 1 });
    return async () => {
        try { await cdp.send('Page.stopScreencast'); } catch { /* закрыто */ }
        fs.writeFileSync(`${dir}/times.txt`, times.join('\n'));
        await cdp.detach().catch(() => {});
        return n;
    };
}

module.exports = { installRecorder, startRec, stopRec, summarize, startScreencast };
