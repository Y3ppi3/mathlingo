// src/features/mascot/journey/spring.ts
//
// Пружина перелёта Чубзика — без DOM, проверяется юнит-тестами.
//
// Пружина ведёт не абсолютное положение, а СМЕЩЕНИЕ от цели (якоря):
// Чубзик рисуется в «цель + смещение», смещение затухает к нулю. Отсюда:
//  • прокрутка во время перелёта не заставляет его «догонять» якорь —
//    цель измеряется заново каждый кадр, смещение от неё не меняется;
//  • смена цели посреди пути: смещение += старая цель − новая цель —
//    положение и скорость непрерывны, перелёт не начинается заново.
//
// Два критически демпфированных звена подряд: первое («ведущее») тянется
// к цели, второе (то, что видно) — к первому. Получается плавный разгон и
// плавное торможение без перелёта через цель (нет колебаний у шапки), а
// разница между звеньями — направление и сила «наклона» персонажа: она
// появляется раньше, чем заметное движение (предвосхищение), и гаснет при
// посадке.
//
// Интегрирование фиксированными подшагами по 1 мс: траектория одинакова на
// 60, 120 и 144 Гц. Долгая пауза (вкладка в фоне) не «проматывается» —
// Чубзик сразу оказывается на месте.

export interface Vec3 { x: number; y: number; s: number }

export interface SpringState {
    /** Ведущее звено: смещение и скорость. */
    lead: Vec3; leadV: Vec3;
    /** Видимое звено: смещение (то, что рисуется) и скорость. */
    pos: Vec3; vel: Vec3;
    /** Собственная частота, рад/с: чем больше, тем быстрее перелёт. */
    omega: number;
    /**
     * Множители частоты по осям: путь «уголком». При влёте в шапку x быстрее
     * y — Чубзик сначала смещается вбок под шапкой и только потом поднимается
     * в своё место, а не летит поперёк логотипа; при вылете — наоборот.
     */
    axes: Vec3;
}

const ZERO: Vec3 = { x: 0, y: 0, s: 0 };
const H = 1 / 1000; // подшаг, с
/** Длиннее этого кадр не интегрируется: вкладка была в фоне — сразу на месте. */
export const MAX_FRAME_MS = 250;

export const zero = (): Vec3 => ({ ...ZERO });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, s: a.s + b.s });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, s: a.s - b.s });
export const len = (a: Vec3) => Math.hypot(a.x, a.y, a.s);

const EVEN: Vec3 = { x: 1, y: 1, s: 1 };

export function rest(): SpringState {
    return { lead: zero(), leadV: zero(), pos: zero(), vel: zero(), omega: 12, axes: EVEN };
}

/** Какая ось движется первой: x (влёт в шапку), y (вылет из неё) или обе вместе. */
export type Lead = 'x' | 'y' | null;
export function axesFor(lead: Lead): Vec3 {
    if (lead === 'x') return { x: 1.8, y: 1, s: 1 };
    if (lead === 'y') return { x: 1, y: 1.4, s: 1.15 };
    return EVEN;
}

/**
 * Длительность перелёта на расстояние d (px): короткие — около 300 мс,
 * дальние — до 700 мс. Каскад двух звеньев подходит к цели на полпикселя
 * примерно за 10/ω (короткие) … 13/ω (дальние): K = 12 — середина.
 */
export function omegaFor(distance: number): number {
    const ms = Math.min(700, Math.max(300, 300 + distance * 0.5));
    return 12 / (ms / 1000);
}

/** «Дальность» перелёта для выбора длительности: путь или изменение размера. */
export const reach = (o: Vec3) => Math.max(Math.hypot(o.x, o.y), Math.abs(o.s));

/** Начать перелёт со смещения offset (текущая скорость сохраняется). */
/**
 * Перенос цели: смещение пересчитывается так, что видимое положение не
 * меняется, скорость сохраняется (прерванный перелёт продолжается). Оба
 * звена сдвигаются на одну величину — разница между ними (наклон) не скачет.
 */
export function retarget(st: SpringState, oldTarget: Vec3, newTarget: Vec3, lead: Lead = null): SpringState {
    const d = sub(oldTarget, newTarget);
    const next = { ...st, lead: add(st.lead, d), pos: add(st.pos, d), axes: axesFor(lead) };
    next.omega = omegaFor(reach(next.pos));
    return next;
}

function axis(x: number, v: number, target: number, w: number, h: number): [number, number] {
    // Полунеявный Эйлер для x'' = −2ωx' − ω²(x − target): устойчив при ωh ≪ 1.
    const a = -2 * w * v - w * w * (x - target);
    const nv = v + a * h;
    return [x + nv * h, nv];
}

/** Шаг на dtMs миллисекунд. Длинная пауза — сразу в покой. */
export function step(st: SpringState, dtMs: number): SpringState {
    if (!(dtMs > 0)) return st;
    if (dtMs > MAX_FRAME_MS) return rest();
    let { lead, leadV, pos, vel } = st;
    const w = st.omega;
    // Ведущее звено чуть быстрее видимого: наклон появляется заранее.
    const wl = w * 1.15;
    let t = dtMs / 1000;
    while (t > 1e-9) {
        const h = Math.min(H, t);
        t -= h;
        const nl = { ...lead }; const nlv = { ...leadV };
        const np = { ...pos }; const nv = { ...vel };
        for (const k of ['x', 'y', 's'] as const) {
            const m = st.axes[k];
            [nl[k], nlv[k]] = axis(lead[k], leadV[k], 0, wl * m, h);
            [np[k], nv[k]] = axis(pos[k], vel[k], nl[k], w * m, h);
        }
        lead = nl; leadV = nlv; pos = np; vel = nv;
    }
    return { lead, leadV, pos, vel, omega: st.omega, axes: st.axes };
}

/** В покое: смещение и скорость меньше долей пикселя. */
export function settled(st: SpringState, eps = 0.5): boolean {
    return len(st.pos) < eps && len(st.lead) < eps && len(st.vel) < eps * 20 && len(st.leadV) < eps * 20;
}

/** Прямоугольник препятствия (текст, кнопка) в координатах окна. */
export interface Rect { l: number; t: number; r: number; b: number }

const COVER_EPS = 0.08;

/**
 * Сколько текста закроет перелёт: кадр за кадром (16 мс) до покоя — доля
 * закрытого у самого закрытого препятствия (по средней части рисунка, без
 * прозрачных полей SVG), сумма по кадрам с заметным перекрытием. Единица —
 * кадр полного перекрытия. Цель — где Чубзик сядет.
 */
export function coverCost(st: SpringState, target: Vec3, obstacles: readonly Rect[]): number {
    let cost = 0;
    let cur = st;
    for (let t = 0; t < 1500 && !settled(cur); t += 16) {
        cur = step(cur, 16);
        const s = target.s + cur.pos.s;
        const m = s * 0.18;
        const l = target.x + cur.pos.x + m; const tp = target.y + cur.pos.y + m;
        const r = l + s - 2 * m; const b = tp + s - 2 * m;
        const area = (r - l) * (b - tp);
        if (!(area > 0)) continue;
        let worst = 0;
        for (const o of obstacles) {
            const w = Math.min(r, o.r) - Math.max(l, o.l);
            const h = Math.min(b, o.b) - Math.max(tp, o.t);
            if (w <= 0 || h <= 0) continue;
            worst = Math.max(worst, (w * h) / Math.min(area, (o.r - o.l) * (o.b - o.t)));
        }
        // Касание края строки (≤ 8 %) — не перекрытие.
        if (worst > COVER_EPS) cost += worst;
    }
    return cost;
}

const LEADS: Lead[] = ['x', 'y', null];

export interface Route { lead: Lead; cost: number }

/**
 * Путь перелёта из from в target: какой осью вести и сколько текста он всё
 * равно закроет (coverCost). Обычный выбор — preferred (в шапку — сначала
 * вбок, из шапки — сначала вниз); другая ось — только если её путь закрывает
 * заметно меньше (на полкадра полного перекрытия). Если чистого пути нет
 * (cost велик) — перелёт заменяется «нырком» (MascotJourney).
 */
export function pickRoute(st: SpringState, from: Vec3, target: Vec3, preferred: Lead, obstacles: readonly Rect[]): Route {
    const costOf = (lead: Lead) => (obstacles.length ? coverCost(retarget(st, from, target, lead), target, obstacles) : 0);
    let best: Route = { lead: preferred, cost: costOf(preferred) };
    if (best.cost < 0.5) return best;
    for (const lead of LEADS) {
        if (lead === preferred) continue;
        const cost = costOf(lead);
        if (cost < best.cost - 0.5) best = { lead, cost };
    }
    return best;
}

/** Наклон корпуса (градусы) по разнице звеньев и скорости по x. */
export function leanDeg(st: SpringState, size: number): number {
    if (size <= 0) return 0;
    // Ведущее звено ближе к цели: (pos − lead) смотрит «назад», наклон — вперёд.
    const ahead = (st.pos.x - st.lead.x) / size;
    const deg = -ahead * 18 + (st.vel.x / Math.max(80, size)) * 0.6;
    return Math.max(-7, Math.min(7, deg));
}
