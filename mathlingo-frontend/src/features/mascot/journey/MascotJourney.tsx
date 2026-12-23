// src/features/mascot/journey/MascotJourney.tsx
//
// «Один Чубзик — много мест». На странице живёт ОДИН рендерер Чубзика —
// слой поверх контента (MascotTransitionLayer, портал в <body>: backdrop-blur
// шапки ломает position: fixed у потомков). Места, где он может сидеть, —
// пустые якоря фиксированного размера (MascotAnchor): место зарезервировано в
// раскладке, перелёты не сдвигают контент. Слой не перехватывает клики.
//
// Слои преобразований (каждый пишет только свой transform — они не спорят):
//   слой положения   .mascot-journey-layer  translate3d(x, y) + opacity
//   слой масштаба    .mj-scale              scale(size / 288)
//   слой корпуса     .mj-body               наклон в пути, сжатие при посадке
//   персонаж         <Chubzik>              дыхание, моргание, лапки, лицо —
//                                           CSS-анимации внутри SVG
// Вторичное движение ушей и хохолка — CSS-переменная --ck-follow, переход
// «полный персонаж ↔ голова в шапке» — --ck-compact (chubzik.css).
//
// Движение:
//  • сидя на якоре в контенте, слой стоит в координатах документа
//    (position: absolute) — прокрутку двигает компоновщик браузера, без
//    отставания на кадр (на iPhone с инерционной прокруткой особенно);
//  • в шапке, в пути и в паре «приветствие ↔ шапка» — position: fixed;
//  • смена места — пружина по смещению от цели (spring.ts): прерванный
//    перелёт продолжается из текущей точки с текущей скоростью;
//  • дальний путь и узкий экран — короткий «нырок» вместо пролёта над
//    текстом; Чубзика не было видно или сменилась страница — появление на
//    месте, без перелёта по устаревшим координатам (geometry.chooseTransit);
//  • «Уменьшить движение» или анимации, выключенные в «Мой Чубзик», — сразу
//    на месте, без перелётов и появления.
//
// Все чтения раскладки — в начале кадра, все записи — в конце. React-состояние
// меняется только при смене сцены, а не на каждый кадр.
import {
    useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import Chubzik from '../../../components/mascot/Chubzik';
import { useReducedMotion } from '../../../hooks/useMotion';
import { useMascotAppearance } from '../appearanceContext';
import { MascotSceneRegistry, type AnchorEntry, type MascotScene } from './sceneRegistry';
import { JourneyContext, useMascotJourney, type JourneyApi } from './journeyContext';
import { resolveScene, useMascotAnimationController } from './useMascotAnimationController';
import {
    RETURN_LOCK, boxOf, chooseTransit, compactness, pairBox, pairProgress, selectAnchor,
    type Box, type Candidate, type Viewport,
} from './geometry';
import {
    MAX_FRAME_MS, leanDeg, pickRoute, rest, retarget, settled, step, type Rect, type Route, type SpringState, type Vec3,
} from './spring';

/** Базовый размер рендерера; на месте масштабируется transform: scale. */
const BASE = 288;
/** «Нырок»: исчезновение на старом месте и появление у цели, мс. */
const HOP_OUT_MS = 110;
const APPEAR_MS = 220;
/** Посадка после перелёта: короткое сжатие корпуса, мс. */
const SETTLE_MS = 200;
/** Быстрее этого (px/мс) прокрутка считается рывком. */
const FAST_SCROLL = 2.2;
const FAST_HOLD_MS = 150;
/**
 * Перелёт, который закроет больше текста (кадров полного перекрытия,
 * spring.coverCost), заменяется «нырком».
 */
const ROUTE_MAX_COST = 1;
/** Меньше этого (px) окно считается вырожденным. */
const MIN_VIEWPORT = 50;

export function MascotJourneyProvider({ children }: { children: ReactNode }) {
    const registry = useMemo(() => new MascotSceneRegistry(), []);
    const controller = useMascotAnimationController();
    const api = useMemo<JourneyApi>(() => ({ registry, react: controller.react }), [registry, controller.react]);
    return (
        <JourneyContext.Provider value={api}>
            {children}
            <MascotTransitionLayer registry={registry} controller={controller} />
        </JourneyContext.Provider>
    );
}

interface Measured extends Candidate { el: HTMLElement }

function measure(entry: AnchorEntry): Measured {
    const r = entry.el.getBoundingClientRect();
    // Секция, которой принадлежит якорь: по ней решается, «читают» ли её.
    // Секция места; вне секций (вход, регистрация) — всё основное содержимое страницы.
    const section = entry.id === 'header' ? null : entry.el.closest<HTMLElement>('section, [data-mascot-section], main');
    const s = section?.getBoundingClientRect();
    return {
        id: entry.id, el: entry.el, top: r.top, bottom: r.bottom, left: r.left, width: r.width, height: r.height,
        sectionTop: s?.top, sectionBottom: s?.bottom,
        priority: entry.priority, linked: entry.linked,
    };
}

function viewport(): Viewport {
    const header = document.querySelector('nav');
    const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
    // Баннер cookies закрывает низ окна: якорь под ним не считается видимым.
    const banner = document.querySelector('[data-testid="cookie-banner"]');
    const bannerTop = banner ? banner.getBoundingClientRect().top : Infinity;
    const doc = document.documentElement;
    return {
        top: headerBottom, bottom: Math.min(window.innerHeight, bannerTop), scrollY: window.scrollY,
        remaining: Math.max(0, doc.scrollHeight - (window.scrollY + window.innerHeight)),
    };
}

/**
 * Открыто модальное окно (выбор аватара, cookies, итог игры) — слой
 * прячется, чтобы Чубзик не висел поверх затемнения. В шапке он прячется
 * только под окнами выше шапки (z ≥ 50), в контенте — под любыми (z ≥ 40).
 */
function overlayOpen(minZ: number): boolean {
    for (const el of document.querySelectorAll<HTMLElement>('.fixed.inset-0')) {
        if (el.closest('[data-testid="mascot-journey"]')) continue;
        if (el.getClientRects().length && Number(getComputedStyle(el).zIndex) >= minZ) return true;
    }
    return false;
}

const vec = (b: Box): Vec3 => ({ x: b.x, y: b.y, s: b.size });

/**
 * Текст и элементы управления в окне — препятствия для выбора пути
 * перелёта (spring.pickRoute). Строки текста, а не блоки-контейнеры; контент
 * под шапкой не виден и не считается. Читается только при смене места.
 */
function obstacles(top: number): Rect[] {
    const out: Rect[] = [];
    const vh = window.innerHeight;
    const add = (r: DOMRect | DOMRectReadOnly, inNav: boolean) => {
        const t = inNav ? r.top : Math.max(r.top, top);
        if (r.width < 2 || r.bottom - t < 2 || r.bottom < 0 || t > vh) return;
        out.push({ l: r.left, t, r: r.right, b: r.bottom });
    };
    const skip = '[data-testid="mascot-journey"],[data-mascot-anchor],[aria-hidden="true"],.sr-only,script,style';
    const range = document.createRange();
    for (const root of document.querySelectorAll<HTMLElement>('nav, main')) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.nodeValue?.trim()) continue;
            const pe = n.parentElement;
            if (!pe || pe.closest(skip)) continue;
            // Визуально скрытый текст (подпись логотипа на узком экране):
            // предок шириной ≤ 1,5 px.
            let hidden = false;
            for (let q: HTMLElement | null = pe, i = 0; q && i < 5; q = q.parentElement, i++) {
                if (q.getBoundingClientRect().width <= 1.5) { hidden = true; break; }
            }
            if (hidden) continue;
            range.selectNodeContents(n);
            const inNav = root.tagName === 'NAV';
            for (const r of range.getClientRects()) add(r, inNav);
        }
        for (const el of root.querySelectorAll<HTMLElement>('button, input, select, textarea')) {
            if (el.closest(skip) || el.querySelector('[data-mascot-anchor]')) continue;
            add(el.getBoundingClientRect(), root.tagName === 'NAV');
        }
    }
    return out;
}

/** Нырок: где исчез (doc — координаты документа, слой под шапкой). */
interface Hop { from: Box; start: number; doc: boolean }
interface Appear { start: number }

interface LayerState {
    current: string | null;
    /** Элемент текущего якоря: другой элемент с тем же id — уже другая страница. */
    currentEl: HTMLElement | null;
    spring: SpringState;
    /** Последнее нарисованное положение (viewport). */
    box: Box | null;
    hop: Hop | null;
    appear: Appear | null;
    /** Посадка после перелёта: время начала и сила. */
    land: { start: number; k: number } | null;
    /** Перелёт идёт (для посадки и реакции прилёта). */
    moving: boolean;
    /** Вторичное движение ушей и хохолка: угол и скорость (затухающий осциллятор). */
    follow: number; followV: number;
    raf: number;
    last: number;
    /** Реакция прилёта ждёт конца пути. */
    arrival: { id: string; scene: MascotScene; ms?: number } | null;
    /** Скорость прокрутки (px/мс, сглаженная) и время последнего события прокрутки. */
    scrollV: number; scrollT: number; scrollY: number;
    /** До этого момента прокрутка считается быстрой. */
    fastUntil: number;
    /** Режим и прокрутка последнего кадра: положение в документе едет со страницей. */
    boxDoc: boolean; boxScrollY: number; boxOpacity: number;
    /** Последняя смена места: откуда и при какой прокрутке (гистерезис возврата). */
    lastSwitch: { from: string; scrollY: number; vw: number; vh: number } | null;
    written: string;
}

function MascotTransitionLayer({ registry, controller }: {
    registry: MascotSceneRegistry;
    controller: ReturnType<typeof useMascotAnimationController>;
}) {
    const appearance = useMascotAppearance();
    const reduced = useReducedMotion();
    const instant = reduced || !appearance.animations;
    const instantRef = useRef(instant);
    instantRef.current = instant;

    const layerRef = useRef<HTMLDivElement>(null);
    const scaleRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const [anchorId, setAnchorId] = useState<string | null>(null);
    const [traveling, setTraveling] = useState(false);
    const [compact, setCompact] = useState(false);
    // Сцена якоря может меняться без смены якоря (шаги демо) — перечитываем.
    const [, setSceneVersion] = useState(0);

    const state = useRef<LayerState>({
        current: null, currentEl: null, spring: rest(), box: null, hop: null, appear: null, land: null,
        moving: false, follow: 0, followV: 0, raf: 0, last: 0, arrival: null, lastSwitch: null, scrollV: 0, scrollT: 0, scrollY: 0, fastUntil: 0, boxDoc: false, boxScrollY: 0, boxOpacity: 1, written: '',
    });
    const reactRef = useRef(controller.react);
    reactRef.current = controller.react;
    const clearRef = useRef(controller.clear);
    clearRef.current = controller.clear;
    const travelingRef = useRef(false);
    const compactRef = useRef(false);
    // Сцена текущего якоря, которую задаёт страница (шаги демо): её изменение
    // — более свежее событие, чем реакция на прилёт, и отменяет её.
    const sceneKey = useRef('');

    const setTravel = useCallback((v: boolean) => {
        if (travelingRef.current !== v) { travelingRef.current = v; setTraveling(v); }
    }, []);

    const frame = useCallback((now: number) => {
        const s = state.current;
        s.raf = 0;
        // Кадр после простоя: время с прошлого кадра не «проматывается».
        const dt = s.last ? Math.max(0, now - s.last) : 0;
        s.last = now;
        const instantNow = instantRef.current;

        // ---- чтения раскладки --------------------------------------------
        const vp = viewport();
        const vw = window.innerWidth; const vh = window.innerHeight;
        // Вырожденное окно (свёрнутая вкладка, снимок экрана в Chromium на
        // мгновение даёт 1×1): мерить нечего — ждём нормального размера.
        if (vw < MIN_VIEWPORT || vh < MIN_VIEWPORT) { s.last = 0; return; }
        const sx = window.scrollX; const sy = window.scrollY;
        const candidates = registry.all().map(measure);
        const byId = new Map(candidates.map((c) => [c.id, c]));
        const header = byId.get('header');
        const layer = layerRef.current;
        if (!header || !layer) {
            // Нет шапки (админка) — и путешествовать некуда.
            if (s.current !== null) { s.current = null; s.currentEl = null; setAnchorId(null); }
            s.box = null; s.hop = null; s.appear = null; s.spring = rest(); s.last = 0;
            if (layer) { layer.style.visibility = 'hidden'; s.written = ''; }
            return;
        }
        const headerBox = boxOf(header);
        // Только что покинутое место недоступно, пока прокрутка не ушла
        // на RETURN_LOCK окна от точки смены: у границы секций нет «пинг-понга».
        // Ушла — блокировка снята насовсем (иначе, вернувшись к той же точке,
        // Чубзика снова не пустили бы на место и он залип бы в шапке); после
        // смены размера окна (поворот, ресайз) прежнее место тоже доступно.
        if (s.lastSwitch && (s.lastSwitch.vw !== vw || s.lastSwitch.vh !== vh
            || Math.abs(vp.scrollY - s.lastSwitch.scrollY) >= (vp.bottom - vp.top) * RETURN_LOCK)) s.lastSwitch = null;
        const lock = s.lastSwitch?.from ?? null;
        // Быстрая прокрутка (рывок колесом, «свайп» на телефоне): новые места в
        // контенте не принимают Чубзика — он не ныряет по каждой секции, мимо
        // которой пролетает страница, а ждёт в шапке, пока прокрутка утихнет.
        // «Быстро» держится немного после последнего рывка: на развороте
        // прокрутки скорость на миг падает до нуля — это ещё не остановка.
        const fast = now < s.fastUntil;
        const next = selectAnchor(candidates, vp, s.current, lock, fast);
        let gliding = false;
        let docked = false;
        const targetOf = (id: string): Box | null => {
            const c = byId.get(id);
            if (!c) return null;
            if (!c.linked) return boxOf(c);
            // Пара «приветствие ↔ шапка»: точка — функция прокрутки.
            const here = boxOf(c);
            const doc = { ...here, y: here.y + vp.scrollY };
            let p = pairProgress(doc.y + doc.size / 2, headerBox.y + headerBox.size / 2, vp.scrollY);
            if (instantNow) p = p < 0.5 ? 0 : 1;
            gliding = p > 0.02 && p < 0.98;
            docked = p >= 0.98;
            return pairBox(doc, headerBox, p);
        };
        const overlay = overlayOpen(next !== 'header' && !byId.get(next)?.linked ? 40 : 50);

        // ---- логика ------------------------------------------------------
        const prevCandidate = s.current ? byId.get(s.current) : undefined;
        const pageChanged = s.current !== null && (!byId.has(s.current) || byId.get(s.current)!.el !== s.currentEl);
        const target = targetOf(next)!;
        let animating = false;

        if (next !== s.current || pageChanged) {
            const first = s.current === null;
            // Реакция прежнего места больше не к месту.
            clearRef.current();
            s.arrival = null;
            // Где Чубзик виден сейчас — последнее нарисованное положение; если
            // он стоял в документе, оно уехало вместе со страницей. Почти
            // прозрачный (нырок, появление) — считается невидимым.
            const visible = s.box && !pageChanged && s.boxOpacity >= 0.6
                ? { ...s.box, y: s.box.y - (s.boxDoc ? vp.scrollY - s.boxScrollY : 0) }
                : null;
            const hopping = !!s.hop && !pageChanged;
            let transit = instantNow || first ? 'place'
                : chooseTransit(visible, target, vw, vh, {
                    involvesHeader: next === 'header' || s.current === 'header',
                    fromHeader: s.current === 'header' || (!!prevCandidate?.linked),
                    topInset: vp.top,
                });
            // Путь перелёта: какой осью вести (в шапку — сначала вбок, из
            // шапки — сначала вниз, чтобы не идти поперёк логотипа и меню).
            // Если любой путь закроет текст — например, на широком экране
            // заголовок hero лежит между шапкой и Чубзиком, а над ним
            // логотип, — вместо перелёта «нырок».
            // Смещение — от видимого положения, скорость сохраняется.
            const from = visible && { x: visible.x - s.spring.pos.x, y: visible.y - s.spring.pos.y, s: visible.size - s.spring.pos.s };
            let route: Route | null = null;
            if (transit === 'flight' && from && !hopping) {
                const preferred = next === 'header' ? 'x' : s.current === 'header' ? 'y' : null;
                route = pickRoute(s.spring, from, vec(target), preferred, obstacles(vp.top));
                if (route.cost > ROUTE_MAX_COST) transit = 'hop';
            }
            s.land = null;
            if (hopping) {
                // Нырок уже идёт — доигрывается; появится Чубзик у новой цели.
                s.spring = rest();
                s.appear = null;
            } else if (transit === 'flight' && from && route) {
                s.hop = null;
                s.spring = retarget(s.spring, from, vec(target), route.lead);
                s.appear = null;
                s.moving = true;
            } else if (transit === 'hop' && visible) {
                s.appear = null;
                // Сидел в контенте — исчезает там же, в координатах документа
                // и под шапкой (не выскакивает поверх неё).
                const fromContent = s.current !== 'header' && !prevCandidate?.linked;
                s.hop = { from: fromContent ? { ...visible, y: visible.y + sy } : visible, start: now, doc: fromContent };
                s.spring = rest();
                s.moving = true;
            } else {
                // Сразу на месте; после смены страницы — короткое появление.
                s.hop = null;
                s.spring = rest();
                s.appear = first || instantNow ? null : { start: now };
                s.moving = !!s.appear;
            }
            s.lastSwitch = pageChanged || first ? null : { from: s.current!, scrollY: vp.scrollY, vw, vh };
            s.current = next;
            s.currentEl = byId.get(next)!.el;
            setAnchorId(next);
            const arriving = registry.get(next)?.arrive;
            if (arriving && !instantNow) {
                const { ms, ...scene } = arriving;
                s.arrival = { id: next, scene, ms };
            }
        }

        // Пружина: шаг по времени кадра; долгая пауза (фон) — сразу на месте.
        if (instantNow || dt > MAX_FRAME_MS) { s.spring = rest(); s.hop = null; s.appear = null; }
        else s.spring = step(s.spring, dt);

        let box: Box = { x: target.x + s.spring.pos.x, y: target.y + s.spring.pos.y, size: target.size + s.spring.pos.s };
        let opacity = 1;
        let pop = 1; // масштаб появления
        if (s.hop) {
            const t = (now - s.hop.start) / HOP_OUT_MS;
            if (t < 1) {
                box = s.hop.doc ? { ...s.hop.from, y: s.hop.from.y - sy } : s.hop.from;
                opacity = 1 - t;
                pop = 1 - 0.1 * t;
                animating = true;
            } else {
                s.hop = null;
                s.appear = { start: now };
            }
        }
        if (!s.hop && s.appear) {
            const t = (now - s.appear.start) / APPEAR_MS;
            if (t < 1) {
                const e = 1 - (1 - t) * (1 - t);
                opacity = e;
                pop = 0.9 + 0.1 * e;
                box = { ...box, y: box.y + (1 - e) * 10 };
                animating = true;
            } else {
                s.appear = null;
            }
        }
        const springBusy = !settled(s.spring);
        // Пока прокрутка быстрая — следующий кадр нужен и без событий: когда
        // она утихнет, Чубзик займёт место у секции.
        animating ||= springBusy || fast;
        if (!springBusy && !s.hop && !s.appear) {
            if (s.moving) {
                s.moving = false;
                // Посадка: короткое сжатие корпуса, если путь был заметным.
                if (!instantNow) s.land = { start: now, k: 1 };
            }
            s.spring = rest();
            box = { ...target };
            if (s.arrival && s.arrival.id === s.current) {
                const a = s.arrival;
                s.arrival = null;
                reactRef.current(a.scene, a.ms);
            }
        }

        // Корпус: наклон в пути (ведущее звено пружины — раньше видимого:
        // наклон появляется до заметного движения), сжатие при посадке.
        let lean = s.hop || instantNow ? 0 : leanDeg(s.spring, box.size);
        let scaleX = 1; let scaleY = 1;
        const vy = s.spring.vel.y;
        if (!instantNow && box.size > 0 && springBusy) {
            // Лёгкое вытягивание по вертикальной скорости.
            const st = Math.min(0.035, Math.abs(vy) / Math.max(120, box.size) * 0.004);
            scaleY = 1 + st; scaleX = 1 - st * 0.6;
        }
        if (s.land) {
            const t = (now - s.land.start) / SETTLE_MS;
            if (t >= 1) s.land = null;
            else {
                const w = Math.sin(Math.PI * t) * (1 - t);
                scaleX = 1 + 0.05 * w; scaleY = 1 - 0.06 * w;
                animating = true;
            }
        }
        // Уши и хохолок отстают: слабо демпфированный осциллятор, который
        // тянется к наклону в обратную сторону (запаздывание и мягкий отскок).
        if (dt > 0 && dt <= MAX_FRAME_MS && !instantNow) {
            const w = 16; const zeta = 0.42;
            const goal = -lean * 1.4;
            let left = dt / 1000;
            while (left > 1e-9) {
                const h = Math.min(1 / 250, left); left -= h;
                const a = -2 * zeta * w * s.followV - w * w * (s.follow - goal);
                s.followV += a * h; s.follow += s.followV * h;
            }
            if (Math.abs(s.follow) > 0.05 || Math.abs(s.followV) > 0.5) animating = true;
            else { s.follow = 0; s.followV = 0; }
        } else if (instantNow) { s.follow = 0; s.followV = 0; lean = 0; }

        s.box = box;
        s.boxOpacity = opacity;
        const k = compactness(box.size);
        const onContent = next !== 'header' && !byId.get(next)?.linked;
        // В документе — только сидя на месте в контенте: тогда прокрутку
        // ведёт компоновщик, а не скрипт.
        // Посадочное сжатие, запаздывание ушей и появление — внутри слоя и
        // прозрачностью: место при этом уже точное, прокрутку ведёт браузер.
        const docMode = (onContent && !springBusy && !s.hop) || (!!s.hop && s.hop.doc);

        // Привязан к месту в контенте (даже в перелёте на fixed-слое цель
        // едет со страницей) — при следующей смене цели сдвиг прокрутки учтётся.
        s.boxDoc = onContent || docMode;
        s.boxScrollY = sy;

        // ---- записи ------------------------------------------------------
        const hidden = overlay || box.size < 1;
        const x = docMode ? box.x + sx : box.x;
        const y = docMode ? box.y + sy : box.y;
        const key = hidden ? 'hidden'
            : `${docMode ? 'a' : 'f'}|${x.toFixed(2)}|${y.toFixed(2)}|${box.size.toFixed(2)}|${opacity.toFixed(3)}|${pop.toFixed(3)}|${lean.toFixed(2)}|${scaleX.toFixed(4)}|${scaleY.toFixed(4)}|${s.follow.toFixed(2)}|${k.toFixed(3)}`;
        if (key !== s.written) {
            s.written = key;
            if (hidden) layer.style.visibility = 'hidden';
            else {
                layer.style.visibility = 'visible';
                layer.style.position = docMode ? 'absolute' : 'fixed';
                layer.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
                layer.style.opacity = opacity < 1 ? opacity.toFixed(3) : '';
                if (scaleRef.current) scaleRef.current.style.transform = `scale(${((box.size / BASE) * pop).toFixed(5)})`;
                if (bodyRef.current) {
                    bodyRef.current.style.transform = lean !== 0 || scaleX !== 1 || scaleY !== 1
                        ? `rotate(${lean.toFixed(2)}deg) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})` : '';
                }
                layer.style.setProperty('--ck-follow', `${s.follow.toFixed(2)}deg`);
                layer.style.setProperty('--ck-compact', k.toFixed(3));
            }
        }
        // Для тестов и отладки — во viewport, независимо от режима.
        layer.dataset.x = box.x.toFixed(1);
        layer.dataset.y = box.y.toFixed(1);
        layer.dataset.size = box.size.toFixed(1);
        layer.dataset.form = k >= 0.5 ? 'icon' : 'full';
        // Где Чубзик на самом деле: пара в конце пути — в шапке.
        layer.dataset.target = docked ? 'header' : next;
        // Сидя в контенте, Чубзик — часть страницы: уходит ПОД шапку при
        // прокрутке, как текст рядом. Над шапкой — только в ней самой, в
        // паре и в пути.
        layer.dataset.layer = docMode ? 'content' : 'top';

        setTravel(animating || gliding);
        const isCompact = k >= 0.5;
        if (compactRef.current !== isCompact) { compactRef.current = isCompact; setCompact(isCompact); }

        if (animating) s.raf = requestAnimationFrame(frame);
        else s.last = 0;
    }, [registry, setTravel]);

    const schedule = useCallback(() => {
        if (!state.current.raf) state.current.raf = requestAnimationFrame(frame);
    }, [frame]);

    // Первое положение — синхронно до отрисовки, чтобы Чубзик не мигал в углу.
    useLayoutEffect(() => { frame(performance.now()); }, [frame]);

    useEffect(() => {
        const unsubscribe = registry.subscribe(() => {
            const id = state.current.current;
            const nextKey = id ? `${id}|${JSON.stringify(registry.get(id)?.scene ?? {})}` : '';
            const prev = sceneKey.current;
            if (nextKey !== prev) {
                // Тот же якорь, новая сцена от страницы — отменяем реакцию прилёта.
                if (id && prev.startsWith(`${id}|`)) {
                    state.current.arrival = null;
                    clearRef.current();
                }
                sceneKey.current = nextKey;
            }
            setSceneVersion((v) => v + 1);
            schedule();
        });
        // Скорость прокрутки — по событиям (они приходят и при прокрутке,
        // которую ведёт компоновщик, а кадр слоя может быть пропущен).
        const onScroll = () => {
            const st = state.current;
            const t = performance.now(); const y = window.scrollY;
            const dt = t - st.scrollT;
            const v = dt > 0 && dt < 100 ? (y - st.scrollY) / dt : 0;
            st.scrollV = st.scrollV * 0.4 + v * 0.6;
            st.scrollT = t; st.scrollY = y;
            if (Math.abs(st.scrollV) > FAST_SCROLL) st.fastUntil = t + FAST_HOLD_MS;
            schedule();
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', schedule);
        // Вкладка снова видна — кадр без «проматывания» паузы.
        const onVisible = () => { state.current.last = 0; schedule(); };
        document.addEventListener('visibilitychange', onVisible);
        // Перенос строк при смене языка, догрузка контента, баннер cookies.
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
        ro?.observe(document.body);
        // Открытие и закрытие модальных окон. Фильтр — чтобы таймеры и счёт в
        // играх (частые изменения DOM) не запускали замеры на каждом кадре.
        const isOverlay = (n: Node) => n instanceof Element && (n.matches('.fixed') || n.querySelector('.fixed.inset-0') !== null);
        const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver((records) => {
            if (records.some((r) => [...r.addedNodes, ...r.removedNodes].some(isOverlay))) schedule();
        }) : null;
        mo?.observe(document.body, { childList: true, subtree: true });
        const st = state.current;
        return () => {
            unsubscribe();
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', schedule);
            document.removeEventListener('visibilitychange', onVisible);
            ro?.disconnect();
            mo?.disconnect();
            cancelAnimationFrame(st.raf);
            st.raf = 0;
            st.arrival = null;
        };
    }, [registry, schedule]);

    // Включили «уменьшить движение» посреди перелёта — сразу на место.
    useEffect(() => { schedule(); }, [instant, schedule]);

    const entry = anchorId ? registry.get(anchorId) : undefined;
    const scene = resolveScene(entry?.scene, controller.reaction, traveling);

    return createPortal(
        <div
            ref={layerRef}
            className="mascot-journey-layer"
            data-testid="mascot-journey"
            data-anchor={anchorId ?? ''}
            data-traveling={traveling}
            aria-hidden={entry?.label ? undefined : true}
        >
            <div ref={scaleRef} className="mj-scale" data-mascot-box="">
                <div ref={bodyRef} className="mj-body">
                    <Chubzik
                        size={BASE}
                        emotion={scene.emotion}
                        // Голова в шапке — без жестов лапками и реквизита: их не видно.
                        motion={compact ? 'idle' : scene.motion}
                        activity={compact ? 'none' : scene.activity}
                        label={entry?.label}
                        decorative={!entry?.label}
                        journey
                    />
                </div>
            </div>
        </div>,
        document.body,
    );
}

interface AnchorProps {
    id: string;
    className?: string;
    priority?: number;
    linked?: boolean;
    scene?: MascotScene;
    arrive?: AnchorEntry['arrive'];
    label?: string;
    /** Без провайдера (тесты, изолированный рендер) — обычный Чубзик на месте. */
    fallback?: ReactNode;
}

/**
 * Место, куда может сесть Чубзик. Размер задаёт className (квадрат) — он
 * резервирует место в раскладке. Сам Чубзик рисует слой.
 */
export function MascotAnchor({ id, className = '', priority = 0, linked = false, scene, arrive, label, fallback }: AnchorProps) {
    const journey = useMascotJourney();
    const ref = useRef<HTMLDivElement>(null);
    const sceneKey = JSON.stringify(scene ?? {});
    const arriveKey = JSON.stringify(arrive ?? {});

    useLayoutEffect(() => {
        const el = ref.current;
        if (!journey || !el) return;
        journey.registry.set({
            id, el, priority, linked, label,
            scene: JSON.parse(sceneKey) as MascotScene,
            arrive: arrive ? (JSON.parse(arriveKey) as AnchorEntry['arrive']) : undefined,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- сцена сравнивается по сериализации
    }, [journey, id, priority, linked, label, sceneKey, arriveKey]);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!journey || !el) return;
        return () => journey.registry.remove(id, el);
    }, [journey, id]);

    return (
        <div ref={ref} className={`${className} shrink-0`} data-mascot-anchor={id} aria-hidden={journey ? true : undefined}>
            {!journey && fallback}
        </div>
    );
}
