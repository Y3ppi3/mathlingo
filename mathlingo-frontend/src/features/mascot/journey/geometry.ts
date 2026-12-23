// src/features/mascot/journey/geometry.ts
//
// Чистая логика путешествия Чубзика — без DOM, проверяется юнит-тестами:
// выбор якоря по секции, которую читают, с гистерезисом; путь пары
// «приветствие ↔ шапка» по прокрутке; степень «компактности» (полный
// персонаж ↔ голова в шапке); безопасный способ перехода между местами.

export interface Box { x: number; y: number; size: number }

export interface Candidate {
    id: string;
    /** Прямоугольник якоря во viewport. */
    top: number; bottom: number; left: number; width: number; height: number;
    /** Секция страницы, которой принадлежит якорь (по умолчанию — сам якорь). */
    sectionTop?: number; sectionBottom?: number;
    priority: number;
    /** Якорь всегда на экране (position: fixed) — например, панель помощника. */
    fixed?: boolean;
    /** Якорь связан с шапкой прокруткой (приветствие на дашборде). */
    linked?: boolean;
}

export interface Viewport {
    /** Нижний край шапки — всё, что выше, закрыто ею. */
    top: number;
    /** Нижний край свободной области (окно или верх баннера cookies). */
    bottom: number;
    /** window.scrollY — для пары, связанной с прокруткой. */
    scrollY: number;
    /** Сколько ещё можно прокрутить вниз (px); по умолчанию — много. */
    remaining?: number;
}

/** Линия чтения: доля свободной высоты окна от верха. */
export const FOCUS = 0.4;
/** Секция «принимает» Чубзика, если линия чтения не дальше этого от неё (доля высоты). */
export const ENTER_BAND = 0.1;
/** Текущая секция держит его, пока линия чтения не дальше этого (гистерезис). */
export const KEEP_BAND = 0.45;
/** Новый якорь должен быть виден целиком и не ближе этого к шапке (доля высоты). */
export const ENTER_MARGIN = 0.08;
/** Текущий якорь держится, пока видна хотя бы половина. */
export const KEEP_VISIBLE = 0.5;

export function visibleFraction(c: Pick<Candidate, 'top' | 'bottom' | 'height'>, vp: Viewport): number {
    if (c.height <= 0) return 0;
    const v = Math.min(c.bottom, vp.bottom) - Math.max(c.top, vp.top);
    return Math.max(0, v) / c.height;
}

/**
 * Линия чтения. У конца страницы она сползает вниз: последнюю секцию
 * (призыв к регистрации) читают внизу окна — дальше страница не едет.
 */
export function focusLine(vp: Viewport): number {
    const h = vp.bottom - vp.top;
    const rem = vp.remaining ?? Infinity;
    // Сдвиг растянут на целое окно прокрутки: линия движется по странице
    // не намного быстрее самой страницы — гистерезис у последней секции
    // остаётся в сотни пикселей.
    // Отсчёт — от того, сколько страница вообще может проехать: короткая
    // страница (вход, регистрация) не прокручивается — линия на месте.
    const span = Math.min(h, Math.max(0, vp.scrollY) + rem);
    const end = span > 0 && rem < span ? 1 - rem / span : 0;
    return vp.top + h * (FOCUS + 0.35 * end);
}

/** Расстояние от линии чтения до секции якоря (0 — линия внутри секции). */
export function sectionDistance(c: Candidate, focus: number): number {
    const top = c.sectionTop ?? c.top;
    const bottom = c.sectionBottom ?? c.bottom;
    if (focus >= top && focus <= bottom) return 0;
    return Math.min(Math.abs(top - focus), Math.abs(bottom - focus));
}

/** Новая секция отбирает Чубзика у текущей, только если линия чтения ушла
 *  от текущей дальше этого (доля высоты): граница секций — полоса, а не линия. */
export const LEAVE_BAND = 0.18;
/** После смены места прежнее недоступно, пока прокрутка не уйдёт на эту долю окна. */
export const RETURN_LOCK = 0.3;

/**
 * Выбирает якорь для Чубзика.
 *
 * Чубзик сидит у той секции, которую сейчас читают (линия чтения), а не у
 * любой, что мелькнула краем: новый якорь должен быть виден целиком и чуть
 * ниже шапки, а его секция — на линии чтения. Текущий держится, пока виден
 * наполовину и его секция рядом с линией; другая секция отбирает Чубзика,
 * только когда линия чтения ушла от текущей на LEAVE_BAND. Место, которое
 * только что покинули (blocked), снова доступно лишь после заметной
 * прокрутки (RETURN_LOCK, считает слой) — у границы Чубзик не мечется.
 * noEnter — прокрутка быстрая: новые места не принимают Чубзика. Иначе — шапка.
 *
 * Пара «приветствие ↔ шапка» — одно место: пока на странице есть связанный
 * якорь, выбирается он, а путь в шапку ведёт прокрутка (pairBox).
 */
export function selectAnchor(candidates: Candidate[], vp: Viewport, current: string | null, blocked: string | null = null, noEnter = false): string {
    const linked = candidates.find((c) => c.linked && c.id !== 'header');
    if (linked) return linked.id;
    const h = Math.max(1, vp.bottom - vp.top);
    const focus = focusLine(vp);
    // Страница в самом верху или не прокручивается (вход на телефоне):
    // место у верха показать лучше нельзя — достаточно, чтобы оно было
    // видно наполовину.
    const still = vp.scrollY <= 1;
    let keep: { id: string; dist: number } | null = null;
    let best: { id: string; score: number } | null = null;
    for (const c of candidates) {
        if (c.id === 'header') continue;
        const dist = sectionDistance(c, focus);
        if (c.id === current) {
            if (c.fixed || (visibleFraction(c, vp) >= KEEP_VISIBLE && dist <= h * KEEP_BAND)) keep = { id: c.id, dist };
            continue;
        }
        if (c.id === blocked || noEnter) continue;
        const shown = still
            ? c.bottom <= vp.bottom && visibleFraction(c, vp) >= KEEP_VISIBLE
            : visibleFraction(c, vp) >= 0.98 && c.top >= vp.top + h * ENTER_MARGIN;
        const ok = c.fixed || (shown && dist <= h * ENTER_BAND);
        if (!ok) continue;
        const score = dist - c.priority * 10000;
        if (!best || score < best.score) best = { id: c.id, score };
    }
    if (keep && (!best || keep.dist <= h * LEAVE_BAND)) return keep.id;
    return best?.id ?? keep?.id ?? 'header';
}

export const smoothstep = (t: number) => t * t * (3 - 2 * t);
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export function lerpBox(a: Box, b: Box, t: number): Box {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, size: a.size + (b.size - a.size) * t };
}

export function boxOf(c: Pick<Candidate, 'left' | 'top' | 'width' | 'height'>): Box {
    // Чубзик квадратный: вписываем в меньшую сторону и центрируем.
    const size = Math.min(c.width, c.height);
    return { x: c.left + (c.width - size) / 2, y: c.top + (c.height - size) / 2, size };
}

/**
 * Прогресс пары «приветствие → шапка» по прокрутке: 0 — страница наверху,
 * 1 — Чубзик в шапке. anchorCenterY и headerCenterY — центры мест при
 * scrollY = 0. Путь вдвое длиннее расстояния между центрами: в начале центр
 * Чубзика едет ровно с контентом, дальше плавно тормозит у места в шапке.
 * Функция только от scrollY: обратная прокрутка возвращает тем же путём,
 * глубокая ссылка сразу даёт верную точку.
 */
export function pairProgress(anchorCenterY: number, headerCenterY: number, scrollY: number): number {
    const travel = Math.max(96, 2 * (anchorCenterY - headerCenterY));
    return clamp01(scrollY / travel);
}

/**
 * Точка пары при прогрессе p. anchorDoc — место приветствия при scrollY = 0
 * (во viewport), header — место в шапке. Остаток пути g = (1 − p)²: в начале
 * скорость равна скорости прокрутки (Чубзик «приклеен» к приветствию), у
 * шапки — ноль (без перелёта и отскока). Размер меняется в логарифмической
 * шкале: равные доли пути — равные доли размера, конец не «схлопывается».
 */
export function pairBox(anchorDoc: Box, header: Box, p: number): Box {
    const g = (1 - p) * (1 - p);
    const size = header.size * Math.pow(anchorDoc.size / Math.max(1, header.size), g);
    // Центр, а не угол: при смене размера Чубзик не «съезжает» вбок.
    const ac = { x: anchorDoc.x + anchorDoc.size / 2, y: anchorDoc.y + anchorDoc.size / 2 };
    const hc = { x: header.x + header.size / 2, y: header.y + header.size / 2 };
    const cx = hc.x + (ac.x - hc.x) * g;
    const cy = hc.y + (ac.y - hc.y) * g;
    return { x: cx - size / 2, y: cy - size / 2, size };
}

/**
 * Компактность: 0 — персонаж целиком, 1 — голова, как в шапке и favicon.
 * Плавно в узком диапазоне размеров у места в шапке: лапки и тень гаснут,
 * рамка приближается к голове — без мгновенной подмены формы.
 */
export const COMPACT_FROM = 60;
export const COMPACT_TO = 38;
export function compactness(size: number): number {
    return smoothstep(clamp01((COMPACT_FROM - size) / (COMPACT_FROM - COMPACT_TO)));
}

/** Доля рамки Чубзика в видимой области: по ширине — окно, по высоте — от top до height. */
export function onScreenFraction(b: Box, width: number, height: number, top = 0): number {
    if (b.size <= 0) return 0;
    const w = Math.min(b.x + b.size, width) - Math.max(b.x, 0);
    const h = Math.min(b.y + b.size, height) - Math.max(b.y, top);
    return w > 0 && h > 0 ? (w * h) / (b.size * b.size) : 0;
}

export type Transit = 'flight' | 'hop' | 'place';

/**
 * Как перейти из видимого положения from в to.
 *  • place — сразу на месте: Чубзика почти не было видно (вне экрана, под
 *    шапкой, новая страница) или анимации выключены; короткое появление;
 *  • hop — короткий «нырок»: исчезает там, где был (под шапкой — вместе с
 *    контентом), и появляется у цели. Для частично скрытого Чубзика (иначе
 *    он выскочил бы поверх шапки во весь рост), дальних путей и узких
 *    экранов, где прямой путь неизбежно проходит по тексту;
 *  • flight — перелёт пружиной.
 * Перелёт — только если Чубзик виден целиком и путь короче ~половины окна;
 * на узком экране между местами в контенте — только совсем короткий. Путь
 * в шапку и из неё у верха окна — перелёт и на узком экране: шапка —
 * безопасный коридор над текстом. topInset — нижний край шапки.
 */
export function chooseTransit(from: Box | null, to: Box, vw: number, vh: number, opts: { involvesHeader: boolean; topInset?: number; fromHeader?: boolean }): Transit {
    if (!from) return 'place';
    // Из шапки Чубзик виден целиком, хотя он выше её нижнего края.
    const seen = onScreenFraction(from, vw, vh, opts.fromHeader ? 0 : opts.topInset ?? 0);
    if (seen < 0.3) return 'place';
    if (seen < 0.85) return 'hop';
    const dy = Math.abs(from.y + from.size / 2 - (to.y + to.size / 2));
    const dx = Math.abs(from.x + from.size / 2 - (to.x + to.size / 2));
    if (vw < 768 && !opts.involvesHeader) return Math.hypot(dx, dy) > Math.max(to.size, from.size) * 1.5 ? 'hop' : 'flight';
    return dy > vh * 0.45 ? 'hop' : 'flight';
}
