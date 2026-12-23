// Путешествие Чубзика: чистая геометрия, пружина и слой с подменёнными
// размерами якорей (в jsdom нет раскладки — getBoundingClientRect задаём сами).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    chooseTransit, compactness, focusLine, pairBox, pairProgress, selectAnchor, type Candidate, type Viewport,
} from './geometry';
import { MAX_FRAME_MS, coverCost, leanDeg, pickRoute, rest, retarget, settled, step, type Rect, type SpringState } from './spring';
import { MascotAnchor, MascotJourneyProvider } from './MascotJourney';
import { reactionMs, resolveScene } from './useMascotAnimationController';
import { MOTIONS } from '../../../components/mascot/catalog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cand = (id: string, top: number, height = 200, extra: Partial<Candidate> = {}): Candidate =>
    ({ id, top, bottom: top + height, left: 100, width: height, height, priority: 0, ...extra });
// По умолчанию — середина длинной страницы.
const vp = (scrollY = 500, remaining = 5000): Viewport => ({ top: 64, bottom: 900, scrollY, remaining });

describe('выбор места: секция, которую читают', () => {
    it('ни один якорь не подходит — шапка', () => {
        expect(selectAnchor([cand('header', 14, 36), cand('hero', -400)], vp(), null)).toBe('header');
    });

    it('новый якорь — только целиком на экране и в секции на линии чтения', () => {
        // Линия чтения: 64 + 0.4 × 836 ≈ 398.
        const demo = cand('demo', 300, 144, { sectionTop: 200, sectionBottom: 900 });
        expect(selectAnchor([demo], vp(), 'header')).toBe('demo');
        // Секция ещё ниже линии чтения — рано, хотя якорь виден целиком.
        const early = cand('demo', 600, 144, { sectionTop: 560, sectionBottom: 1300 });
        expect(selectAnchor([early], vp(), 'header')).toBe('header');
        // Якорь прижат к шапке — не «заезжаем» под неё.
        const tight = cand('demo', 70, 144, { sectionTop: 0, sectionBottom: 900 });
        expect(selectAnchor([tight], vp(), 'header')).toBe('header');
    });

    it('гистерезис: текущий держится, пока виден наполовину и секция рядом', () => {
        const half = cand('features', 64 - 40, 96, { sectionTop: 0, sectionBottom: 700 }); // видно 56 из 96
        expect(selectAnchor([half], vp(), 'features')).toBe('features');
        expect(selectAnchor([half], vp(), 'header')).toBe('header');
    });

    it('другая секция отбирает Чубзика, только когда линия чтения ушла от текущей', () => {
        const b = (top: number) => cand('b', top, 96, { sectionTop: top - 60, sectionBottom: top + 800 });
        // Линия ≈ 398: секция a кончилась на 40 px выше, b уже на линии — a держится.
        expect(selectAnchor([cand('a', 80, 96, { sectionTop: -200, sectionBottom: 358 }), b(300)], vp(), 'a')).toBe('a');
        // Ушла на ~200 px — b забирает.
        expect(selectAnchor([cand('a', 80, 96, { sectionTop: -200, sectionBottom: 200 }), b(300)], vp(), 'a')).toBe('b');
    });

    it('страница без прокрутки: линия чтения не сползает вниз', () => {
        // Вход: окно 900, прокручивать нечего — место у формы наверху карточки.
        const v: Viewport = { top: 64, bottom: 900, scrollY: 0, remaining: 0 };
        expect(focusLine(v)).toBeCloseTo(64 + 836 * 0.4, 5);
        // Короткая прокрутка (200 px): в начале — обычная линия, в конце — сдвинута.
        expect(focusLine({ ...v, remaining: 200 })).toBeCloseTo(64 + 836 * 0.4, 5);
        expect(focusLine({ ...v, scrollY: 200, remaining: 0 })).toBeCloseTo(64 + 836 * 0.75, 5);
    });

    it('в самом верху страницы место чуть под шапкой всё равно принимает Чубзика', () => {
        const v: Viewport = { top: 64, bottom: 740, scrollY: 0, remaining: 0 };
        const auth = cand('auth', 61, 96, { sectionTop: 0, sectionBottom: 574 });
        expect(selectAnchor([auth], v, 'header')).toBe('auth');
        // В самом верху длинной страницы — так же (выше прокрутить нельзя).
        expect(selectAnchor([auth], { ...v, remaining: 300 }, 'header')).toBe('auth');
        // Уже прокручено — ждёт, пока место выйдет из-под шапки.
        expect(selectAnchor([auth], { ...v, scrollY: 40, remaining: 300 }, 'header')).toBe('header');
    });

    it('только что покинутое место заблокировано (возврат — после заметной прокрутки)', () => {
        const demo = cand('demo', 300, 144, { sectionTop: 200, sectionBottom: 900 });
        expect(selectAnchor([demo], vp(), 'header', 'demo')).toBe('header');
        expect(selectAnchor([demo], vp(), 'header', null)).toBe('demo');
    });

    it('быстрая прокрутка: новые места не принимают, текущее держится', () => {
        const demo = cand('demo', 300, 144, { sectionTop: 200, sectionBottom: 900 });
        expect(selectAnchor([demo], vp(), 'header', null, true)).toBe('header');
        expect(selectAnchor([demo], vp(), 'demo', null, true)).toBe('demo');
    });

    it('колебание у границы на ±90 px не перебрасывает туда-обратно', () => {
        // Две секции: A сверху, B снизу; граница в документе на y = 1000.
        const at = (scroll: number) => [
            cand('a', 300 - scroll, 120, { sectionTop: 0 - scroll, sectionBottom: 1000 - scroll }),
            cand('b', 1100 - scroll, 120, { sectionTop: 1000 - scroll, sectionBottom: 2000 - scroll }),
        ];
        let current: string | null = null;
        let switches = 0;
        const path = [0, 300, 560, 650, 560, 650, 560, 650, 560, 650, 560, 700, 760, 900, 760, 900, 760];
        for (const y of path) {
            const next = selectAnchor(at(y), vp(y), current);
            if (current !== null && next !== current) switches++;
            current = next;
        }
        expect(switches).toBeLessThanOrEqual(2);
    });

    it('у конца страницы линия чтения сползает вниз — последняя секция принимает Чубзика', () => {
        const cta = cand('cta', 600, 112, { sectionTop: 560, sectionBottom: 820 });
        expect(selectAnchor([cta], vp(2000, 5000), 'header')).toBe('header');
        expect(selectAnchor([cta], vp(2000, 0), 'header')).toBe('cta');
    });

    it('пара «приветствие ↔ шапка» — одно место: шапку не выбирает отдельно', () => {
        expect(selectAnchor([cand('header', 14, 36), cand('welcome', -400, 96, { linked: true })], vp(), 'welcome')).toBe('welcome');
    });
});

describe('пара «приветствие ↔ шапка»', () => {
    const anchor = { x: 96, y: 96, size: 96 };
    const header = { x: 96, y: 14, size: 36 };

    // Центры: приветствие 96 + 48 = 144, шапка 14 + 18 = 32 → путь 224 px прокрутки.
    it('прогресс монотонен по прокрутке, путь вдвое длиннее расстояния между центрами', () => {
        const values = [0, 40, 112, 160, 224, 300].map((s) => pairProgress(144, 32, s));
        expect(values[0]).toBe(0);
        for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
        expect(pairProgress(144, 32, 224)).toBe(1);
        expect(pairProgress(144, 32, 112)).toBeCloseTo(0.5, 5);
    });

    it('в начале едет вместе с контентом, у шапки тормозит до нуля, концы точные', () => {
        expect(pairBox(anchor, header, 0)).toEqual(anchor);
        const end = pairBox(anchor, header, 1);
        expect(end.x).toBeCloseTo(header.x, 5); expect(end.y).toBeCloseTo(header.y, 5); expect(end.size).toBeCloseTo(36, 5);
        // Скорость центра по прокрутке: в начале ≈ 1 (как контент), в конце ≈ 0.
        const cy = (s: number) => { const b = pairBox(anchor, header, pairProgress(144, 32, s)); return b.y + b.size / 2; };
        expect((cy(0) - cy(1)) / 1).toBeCloseTo(1, 1);
        expect(Math.abs(cy(223) - cy(224))).toBeLessThan(0.05);
        // Размер монотонно уменьшается, без «схлопывания» в конце.
        let prev = Infinity;
        for (let p = 0; p <= 1.0001; p += 0.05) { const s = pairBox(anchor, header, p).size; expect(s).toBeLessThanOrEqual(prev + 1e-9); prev = s; }
    });

    it('компактность: целиком на месте приветствия, голова в шапке, плавно между', () => {
        expect(compactness(96)).toBe(0);
        expect(compactness(36)).toBe(1);
        const mid = compactness(49);
        expect(mid).toBeGreaterThan(0.2); expect(mid).toBeLessThan(0.8);
    });
});

describe('способ перехода', () => {
    it('не виден (вне экрана, новая страница) — сразу на месте, без перелёта по старым координатам', () => {
        expect(chooseTransit(null, { x: 0, y: 0, size: 96 }, 1440, 900, { involvesHeader: false })).toBe('place');
        expect(chooseTransit({ x: 900, y: -2000, size: 288 }, { x: 900, y: 400, size: 112 }, 1440, 900, { involvesHeader: false })).toBe('place');
    });
    it('далеко — короткий нырок, близко — перелёт, шапка — безопасный коридор', () => {
        expect(chooseTransit({ x: 900, y: 50, size: 200 }, { x: 900, y: 700, size: 100 }, 1440, 900, { involvesHeader: false })).toBe('hop');
        expect(chooseTransit({ x: 900, y: 300, size: 144 }, { x: 900, y: 500, size: 96 }, 1440, 900, { involvesHeader: false })).toBe('flight');
        expect(chooseTransit({ x: 600, y: 100, size: 96 }, { x: 96, y: 14, size: 36 }, 1440, 900, { involvesHeader: true })).toBe('flight');
        // Наполовину под шапкой — нырок под шапкой, а не выскакивание поверх неё во весь рост.
        expect(chooseTransit({ x: 76, y: -55, size: 224 }, { x: 16, y: 14, size: 36 }, 375, 740, { involvesHeader: true, topInset: 64 })).toBe('hop');
        // Из шапки — виден целиком, хотя выше её нижнего края.
        expect(chooseTransit({ x: 16, y: 14, size: 36 }, { x: 16, y: 200, size: 96 }, 375, 740, { involvesHeader: true, topInset: 64, fromHeader: true })).toBe('flight');
        // Узкий экран: прямой путь лежит по тексту — нырок.
        expect(chooseTransit({ x: 100, y: 100, size: 96 }, { x: 100, y: 400, size: 96 }, 375, 740, { involvesHeader: false })).toBe('hop');
    });
});

describe('пружина перелёта', () => {
    // Цель сдвинулась на x вправо: Чубзик стартует левее цели (смещение −x).
    const launchAt = (x: number): SpringState => retarget(rest(), { x: 0, y: 0, s: 0 }, { x, y: 0, s: 0 });
    const run = (st: SpringState, ms: number, hz: number) => {
        const dt = 1000 / hz;
        for (let t = 0; t < ms - 1e-9; t += dt) st = step(st, Math.min(dt, ms - t));
        return st;
    };

    it('смена цели не сдвигает видимое положение', () => {
        let st = launchAt(400);
        st = run(st, 120, 60);
        const visible = 1000 + st.pos.x; // цель 1000
        const re = retarget(st, { x: 1000, y: 0, s: 0 }, { x: 700, y: 0, s: 0 });
        expect(700 + re.pos.x).toBeCloseTo(visible, 6);
        expect(re.vel.x).toBe(st.vel.x); // скорость сохраняется
    });

    it('не зависит от частоты кадров: 60 и 144 Гц дают ту же траекторию', () => {
        for (const ms of [80, 200, 350, 600]) {
            const a = run(launchAt(500), ms, 60);
            const b = run(launchAt(500), ms, 144);
            expect(Math.abs(a.pos.x - b.pos.x)).toBeLessThan(0.5);
        }
    });

    it('без перелёта через цель (у шапки нет отскока) и с плавным разгоном', () => {
        let st = launchAt(600);
        let maxOvershoot = 0;
        const xs: number[] = [];
        for (let i = 0; i < 90; i++) { st = step(st, 1000 / 60); maxOvershoot = Math.max(maxOvershoot, st.pos.x); xs.push(st.pos.x); }
        expect(maxOvershoot).toBeLessThan(0.5);
        // Плавный разгон: первый кадр сдвигает меньше, чем средний.
        expect(Math.abs(xs[1] - xs[0])).toBeLessThan(Math.abs(xs[12] - xs[11]));
        expect(settled(st)).toBe(true);
    });

    it('садится за 300–750 мс в зависимости от расстояния', () => {
        const settleMs = (d: number) => { let st = launchAt(d); let t = 0; while (!settled(st) && t < 3000) { st = step(st, 1000 / 60); t += 1000 / 60; } return t; };
        expect(settleMs(60)).toBeGreaterThanOrEqual(250);
        expect(settleMs(60)).toBeLessThan(500);
        expect(settleMs(700)).toBeLessThanOrEqual(800);
        expect(settleMs(700)).toBeGreaterThan(settleMs(60));
    });

    it('путь «уголком»: при влёте в шапку сначала вбок, потом вверх', () => {
        // Цель выше и левее: смещение (+400, +300) — Чубзик правее и ниже.
        let st = retarget(rest(), { x: 0, y: 0, s: 0 }, { x: -400, y: -300, s: 0 }, 'x');
        st = run(st, 150, 60);
        // Доля пройденного пути по x больше, чем по y.
        expect(1 - st.pos.x / 400).toBeGreaterThan(1 - st.pos.y / 300);
        st = run(st, 2000, 60);
        expect(settled(st)).toBe(true);
    });

    // Раскладка лендинга (замер в Chromium): шапка → hero.
    const r = (l: number, t: number, rr: number, b: number): Rect => ({ l, t, r: rr, b });
    const v = (x: number, y: number, s: number) => ({ x, y, s });

    it('путь из шапки на 1440: прямо вниз — через заголовок; вдоль шапки — через логотип; чистого пути нет', () => {
        const h1 = [r(176, 108, 486, 168), r(176, 160, 585, 220), r(176, 212, 637, 272), r(176, 264, 345, 324)];
        const logo = [r(142, 18, 197, 42), r(197, 18, 257, 42)];
        const from = v(96, 14, 36); const hero = v(856, 228, 288);
        // Обычный путь (сначала вниз) идёт поперёк заголовка.
        expect(coverCost(retarget(rest(), from, hero, 'y'), hero, h1)).toBeGreaterThan(3);
        // Без логотипа — выбирается путь вдоль шапки, он чище.
        const side = pickRoute(rest(), from, hero, 'y', h1);
        expect(side.lead).toBe('x');
        expect(side.cost).toBeLessThan(coverCost(retarget(rest(), from, hero, 'y'), hero, h1) - 0.5);
        // С логотипом над заголовком ни один путь не чист — будет «нырок».
        expect(pickRoute(rest(), from, hero, 'y', [...h1, ...logo]).cost).toBeGreaterThan(1);
    });

    it('путь из шапки на 768: hero прямо под шапкой — обычный путь чист, перелёт остаётся', () => {
        const h1 = [r(241, 476, 527, 532), r(195, 524, 573, 580), r(85, 572, 684, 628)];
        const route = pickRoute(rest(), v(16, 14, 36), v(240, 152, 288), 'y', h1);
        expect(route).toEqual({ lead: 'y', cost: 0 });
    });

    it('без препятствий путь не меняется и ничего не стоит', () => {
        expect(pickRoute(rest(), v(0, 0, 36), v(500, 300, 200), 'y', [])).toEqual({ lead: 'y', cost: 0 });
        expect(pickRoute(rest(), v(0, 0, 36), v(500, 300, 200), 'x', [])).toEqual({ lead: 'x', cost: 0 });
    });

    it('длинная пауза (вкладка в фоне) — сразу на месте, без «проматывания»', () => {
        const st = step(launchAt(500), MAX_FRAME_MS + 1);
        expect(st.pos.x).toBe(0);
        expect(settled(st)).toBe(true);
    });

    it('наклон — в сторону движения и только в пути', () => {
        let st = launchAt(400); // цель справа
        st = run(st, 50, 60);
        expect(leanDeg(st, 100)).toBeGreaterThan(0);
        expect(Math.abs(leanDeg(st, 100))).toBeLessThanOrEqual(7);
        expect(leanDeg(rest(), 100)).toBeCloseTo(0, 6);
    });
});

describe('сцена и реакции', () => {
    it('во время перелёта — без одноразовых жестов и реквизита', () => {
        expect(resolveScene({ emotion: 'happy', motion: 'read', activity: 'book' }, null, true))
            .toEqual({ emotion: 'happy', motion: 'idle', activity: undefined });
        expect(resolveScene({ emotion: 'happy', motion: 'read' }, { motion: 'wave' }, false).motion).toBe('wave');
    });
    it('реакция длится целое число циклов движения — заканчивается в позе покоя', () => {
        for (const motion of ['wave', 'celebrate', 'nod', 'point', 'think', 'bounce'] as const) {
            const ms = reactionMs({ motion });
            expect(ms % MOTIONS[motion].duration, motion).toBe(0);
            expect(ms).toBeGreaterThanOrEqual(1200);
        }
        expect(reactionMs({ motion: 'celebrate' })).toBe(MOTIONS.celebrate.duration); // один прыжок
    });
});

describe('слой путешествия', () => {
    let container: HTMLDivElement;
    let root: Root;
    const rects = new Map<string, () => { top: number; height: number; left?: number }>();
    let scroll = 0;
    let frames: FrameRequestCallback[] = [];
    let clock = 0;
    /** Прогнать кадры по 16 мс на ms миллисекунд «времени». */
    const advance = (ms = 2000) => {
        const end = clock + ms;
        while (frames.length && clock < end) {
            clock += 16;
            const batch = frames; frames = [];
            batch.forEach((cb) => cb(clock));
        }
    };
    const scrollTo = (y: number, ms = 2000) => { scroll = y; act(() => { window.dispatchEvent(new Event('scroll')); advance(ms); }); };

    beforeEach(() => {
        rects.clear();
        scroll = 0;
        clock = performance.now();
        // Один искусственный clock для кадров и для обработчика прокрутки (он
        // меряет скорость по performance.now()). Иначе скорость считалась по
        // реальному времени между событиями теста и зависела от загрузки машины:
        // < 100 мс реального времени → «быстрая прокрутка» → нестабильный результат.
        vi.spyOn(performance, 'now').mockImplementation(() => clock);
        vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
        vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => 6000);
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const id = this.dataset.mascotAnchor ?? this.dataset.sec ?? (this.tagName === 'NAV' ? 'nav' : '');
            const r = rects.get(id)?.() ?? { top: 0, height: 0 };
            const left = r.left ?? 40;
            return { top: r.top, bottom: r.top + r.height, left, right: left + r.height, width: r.height, height: r.height, x: left, y: r.top, toJSON() {} } as DOMRect;
        });
        frames = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.restoreAllMocks();
    });

    const layer = () => document.querySelector<HTMLElement>('[data-testid="mascot-journey"]')!;
    const mascots = () => document.querySelectorAll('[data-testid="chubzik"]');
    const pos = () => ({ x: Number(layer().dataset.x), y: Number(layer().dataset.y), size: Number(layer().dataset.size) });

    function Dashboard({ welcome = true }: { welcome?: boolean }) {
        return (
            <>
                <nav><MascotAnchor id="header" className="h-9 w-9" /></nav>
                {welcome && <MascotAnchor id="welcome" linked className="w-24 h-24" scene={{ emotion: 'happy' }} />}
            </>
        );
    }

    it('один Чубзик: у приветствия, по прокрутке уходит в шапку и возвращается тем же путём', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('welcome', () => ({ top: 96 - scroll, height: 96 }));
        act(() => root.render(<MascotJourneyProvider><Dashboard /></MascotJourneyProvider>));
        expect(mascots()).toHaveLength(1);
        expect(layer().dataset.anchor).toBe('welcome');
        expect(pos().size).toBeCloseTo(96, 0);
        expect(pos().y).toBeCloseTo(96, 0);
        expect(layer().dataset.form).toBe('full');

        const way: { y: number; size: number }[] = [];
        for (const y of [10, 20, 40, 60, 82, 100, 128, 150, 180, 224, 260]) { scrollTo(y, 32); way.push(pos()); }
        for (let i = 1; i < way.length; i++) {
            expect(way[i].size).toBeLessThanOrEqual(way[i - 1].size + 0.01);
            expect(way[i].y).toBeLessThanOrEqual(way[i - 1].y + 0.01);
            expect(way[i].y).toBeGreaterThanOrEqual(14 - 0.01); // не выше места в шапке
        }
        expect(pos().size).toBeCloseTo(36, 0);
        expect(pos().y).toBeCloseTo(14, 0);
        expect(layer().dataset.form).toBe('icon');
        // Пара — одно место: в пути не было «перелётов» между якорями.
        expect(layer().dataset.anchor).toBe('welcome');

        const mid = (scrollTo(60, 32), pos());
        scrollTo(260, 32); scrollTo(60, 32);
        expect(pos().y).toBeCloseTo(mid.y, 3); // та же прокрутка — та же точка
        scrollTo(0, 32);
        expect(pos().size).toBeCloseTo(96, 0);
        expect(mascots()).toHaveLength(1);
    });

    it('страница без якорей контента — компактный Чубзик в шапке', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        act(() => root.render(<MascotJourneyProvider><Dashboard welcome={false} /></MascotJourneyProvider>));
        expect(layer().dataset.anchor).toBe('header');
        expect(layer().style.visibility).toBe('visible');
        expect(layer().dataset.form).toBe('icon');
        expect(layer().style.getPropertyValue('--ck-compact')).toBe('1.000');
    });

    function Landing({ page }: { page: 'login' | 'dash' }) {
        return (
            <>
                <nav><MascotAnchor id="header" className="h-9 w-9" /></nav>
                {page === 'login' && <section data-sec="s-auth"><MascotAnchor id="auth" className="w-24 h-24" /></section>}
                {page === 'dash' && <section data-sec="s-demo"><MascotAnchor id="demo" className="w-24 h-24" /></section>}
            </>
        );
    }

    it('смена страницы: без перелёта по устаревшим координатам — сразу у нового места', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('auth', () => ({ top: 200, height: 96, left: 600 }));
        rects.set('s-auth', () => ({ top: 64, height: 700 }));
        rects.set('demo', () => ({ top: 300, height: 96, left: 100 }));
        rects.set('s-demo', () => ({ top: 64, height: 700 }));
        act(() => root.render(<MascotJourneyProvider><Landing page="login" /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().dataset.anchor).toBe('auth');
        expect(pos().x).toBeCloseTo(600, 0);
        act(() => root.render(<MascotJourneyProvider><Landing page="dash" /></MascotJourneyProvider>));
        act(() => advance(16));
        // Уже на первом кадре — по x на новом месте (появление только по прозрачности и на 10 px по y).
        expect(layer().dataset.anchor).toBe('demo');
        expect(pos().x).toBeCloseTo(100, 0);
        expect(Math.abs(pos().y - 300)).toBeLessThanOrEqual(10);
        act(() => advance(1000));
        expect(pos().y).toBeCloseTo(300, 0);
        expect(layer().style.opacity).toBe('');
    });

    function TwoSections() {
        return (
            <>
                <nav><MascotAnchor id="header" className="h-9 w-9" /></nav>
                <section data-sec="s-a"><MascotAnchor id="a" className="w-24 h-24" /></section>
                <section data-sec="s-b"><MascotAnchor id="b" className="w-24 h-24" /></section>
            </>
        );
    }

    const resizeTo = (w: number, h: number) => {
        vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => w);
        vi.spyOn(window, 'innerHeight', 'get').mockImplementation(() => h);
        act(() => { window.dispatchEvent(new Event('resize')); advance(1500); });
    };

    it('вырожденное окно (1×1 на миг) не уводит Чубзика с места', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('a', () => ({ top: 300, height: 96, left: 900 }));
        rects.set('s-a', () => ({ top: 64, height: 600 }));
        rects.set('b', () => ({ top: 5000, height: 96 }));
        rects.set('s-b', () => ({ top: 5000, height: 100 }));
        act(() => root.render(<MascotJourneyProvider><TwoSections /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().dataset.anchor).toBe('a');
        resizeTo(1, 1);
        expect(layer().dataset.anchor).toBe('a');
        resizeTo(1024, 768);
        expect(layer().dataset.anchor).toBe('a');
    });

    it('после смены размера окна прежнее место снова доступно без прокрутки', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('a', () => ({ top: 300, height: 96, left: 900 }));
        rects.set('s-a', () => ({ top: 64, height: 600 }));
        rects.set('b', () => ({ top: 5000, height: 96 }));
        rects.set('s-b', () => ({ top: 5000, height: 100 }));
        act(() => root.render(<MascotJourneyProvider><TwoSections /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().dataset.anchor).toBe('a');
        // Низкое окно: место не помещается — шапка.
        resizeTo(1024, 200);
        expect(layer().dataset.anchor).toBe('header');
        // Окно снова большое — Чубзик возвращается, прокрутка не нужна.
        resizeTo(1024, 768);
        expect(layer().dataset.anchor).toBe('a');
    });

    it('блокировка возврата снимается, когда прокрутка ушла из полосы: обратно к месту — без залипания в шапке', () => {
        let gone = false; // место на миг пропало (раскладка, низкое окно) — Чубзик ушёл в шапку
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('a', () => ({ top: (gone ? -900 : 300) - scroll, height: 96, left: 900 }));
        rects.set('s-a', () => ({ top: (gone ? -1000 : 64) - scroll, height: 600 }));
        rects.set('b', () => ({ top: 5000 - scroll, height: 96 }));
        rects.set('s-b', () => ({ top: 5000 - scroll, height: 100 }));
        act(() => root.render(<MascotJourneyProvider><TwoSections /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().dataset.anchor).toBe('a');
        gone = true;
        scrollTo(0, 1000);
        expect(layer().dataset.anchor).toBe('header');
        gone = false;
        // Сразу на том же месте прокрутки — ещё заблокировано (нет «пинг-понга»).
        scrollTo(0, 1000);
        expect(layer().dataset.anchor).toBe('header');
        // Ушли далеко и вернулись — место снова доступно.
        scrollTo(1500, 1000);
        scrollTo(0, 1000);
        expect(layer().dataset.anchor).toBe('a');
    });

    it('прерванный перелёт продолжается из текущей точки, без рывка назад', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('a', () => ({ top: 450 - scroll, height: 96, left: 900 }));
        rects.set('s-a', () => ({ top: 64 - scroll, height: 500 }));
        rects.set('b', () => ({ top: 700 - scroll, height: 96, left: 900 }));
        rects.set('s-b', () => ({ top: 564 - scroll, height: 900 }));
        act(() => root.render(<MascotJourneyProvider><TwoSections /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().dataset.anchor).toBe('a');
        // Прокрутка к секции b (a видна целиком — перелёт, не нырок). Через 120 мс — обратно.
        scrollTo(350, 120);
        expect(layer().dataset.anchor).toBe('b');
        // В координатах документа: прокрутка двигает всю страницу вместе с Чубзиком.
        const before = { ...pos(), y: pos().y + scroll };
        scrollTo(0, 16);
        expect(layer().dataset.anchor).toBe('a');
        const after = { ...pos(), y: pos().y + scroll };
        // Положение после смены цели — рядом с прежним (а не прыжок к началу пути).
        expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(40);
        act(() => advance(1500));
        expect(pos().y).toBeCloseTo(450, 0);
    });

    it('сидя в контенте — в координатах документа (прокрутку ведёт браузер), в шапке — fixed', () => {
        rects.set('nav', () => ({ top: 0, height: 64 }));
        rects.set('header', () => ({ top: 14, height: 36 }));
        rects.set('a', () => ({ top: 300 - scroll, height: 96, left: 900 }));
        rects.set('s-a', () => ({ top: 64 - scroll, height: 500 }));
        rects.set('b', () => ({ top: 5000, height: 96 }));
        rects.set('s-b', () => ({ top: 5000, height: 100 }));
        act(() => root.render(<MascotJourneyProvider><TwoSections /></MascotJourneyProvider>));
        act(() => advance(1000));
        expect(layer().style.position).toBe('absolute');
        expect(layer().dataset.layer).toBe('content');
        scrollTo(400);
        expect(layer().dataset.anchor).toBe('header');
        expect(layer().style.position).toBe('fixed');
    });

    it('слой не перехватывает клики и не попадает в дерево доступности', () => {
        rects.set('header', () => ({ top: 14, height: 36 }));
        act(() => root.render(<MascotJourneyProvider><Dashboard welcome={false} /></MascotJourneyProvider>));
        expect(layer().className).toContain('mascot-journey-layer');
        expect(layer().getAttribute('aria-hidden')).toBe('true');
        expect(container.querySelector('[data-mascot-anchor="header"]')!.getAttribute('aria-hidden')).toBe('true');
    });

    it('без шапки (админка) Чубзика нет', () => {
        act(() => root.render(<MascotJourneyProvider><div /></MascotJourneyProvider>));
        expect(layer().style.visibility).toBe('hidden');
    });

    it('без провайдера якорь показывает обычного Чубзика на месте', () => {
        act(() => root.render(<MascotAnchor id="x" fallback={<span data-testid="fb" />} />));
        expect(container.querySelector('[data-testid="fb"]')).not.toBeNull();
    });
});
