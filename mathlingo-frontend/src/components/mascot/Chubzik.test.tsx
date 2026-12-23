import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import Chubzik from './Chubzik';
import { CHUBZIK_STATES, isChubzikState } from './chubzikStates';
import {
    LEGACY_PALETTES, LEGACY_STATES, MASCOT_ACTIVITIES, MASCOT_EXPRESSIONS, MASCOT_MOTIONS, MASCOT_PALETTES, MASCOT_STYLES,
} from './catalog';
import { MascotAppearanceContext } from '../../features/mascot/appearanceContext';
import HintDemo from '../landing/HintDemo';
import { checkDemoAnswer } from '../landing/demoAnswer';
import { changeLocale } from '../../i18n/config';
import { SUPPORTED_LOCALES } from '../../i18n/locales';

// vitest отдаёт импорт .css пустой строкой — читаем исходник напрямую.
const css = readFileSync(`${process.cwd()}/src/components/mascot/chubzik.css`, 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Управляемый IntersectionObserver: тест решает, виден ли элемент.
let ioCallbacks: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
class FakeIO {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { ioCallbacks.push(cb); }
    observe() {}
    disconnect() {}
}

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
    ioCallbacks = [];
    vi.stubGlobal('IntersectionObserver', FakeIO);
    await changeLocale('ru');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});
const svg = () => container.querySelector<SVGSVGElement>('[data-testid="chubzik"]')!;

/**
 * Ищет «+»: короткий вертикальный и короткий горизонтальный отрезки
 * (M x y L x y), пересекающиеся у своих середин. Зубы, полоски и прочие
 * параллельные линии сюда не попадают.
 */
function findPlusSigns(root: Element): string[] {
    const segs: [number, number, number, number][] = [];
    for (const p of root.querySelectorAll('path')) {
        const d = p.getAttribute('d') ?? '';
        for (const m of d.matchAll(/M\s*(-?[\d.]+)\s+(-?[\d.]+)\s*L\s*(-?[\d.]+)\s+(-?[\d.]+)/g)) {
            segs.push([+m[1], +m[2], +m[3], +m[4]]);
        }
    }
    const v = segs.filter(([x1, , x2]) => x1 === x2);
    const h = segs.filter(([, y1, , y2]) => y1 === y2);
    const found: string[] = [];
    for (const [vx, vy1, , vy2] of v) {
        for (const [hx1, hy, hx2] of h) {
            const lenV = Math.abs(vy2 - vy1), lenH = Math.abs(hx2 - hx1);
            if (lenV > 40 || lenH > 40) continue;
            const midV = (vy1 + vy2) / 2, midH = (hx1 + hx2) / 2;
            if (Math.abs(hy - midV) <= lenV * 0.2 && Math.abs(vx - midH) <= lenH * 0.2) found.push(`${vx},${hy}`);
        }
    }
    return found;
}

describe('Chubzik', () => {
    it.each(CHUBZIK_STATES)('старое API state=%s: квадратный холст, размер не зависит от состояния, есть подпись', async (state) => {
        act(() => root.render(<Chubzik state={state} size={120} />));
        expect(svg().getAttribute('data-state')).toBe(state);
        expect(svg().getAttribute('width')).toBe('120');
        expect(svg().getAttribute('height')).toBe('120');
        expect(svg().getAttribute('viewBox')).toBe('0 0 240 240');
        expect(svg().getAttribute('role')).toBe('img');
        expect(svg().getAttribute('aria-label')).toBeTruthy();
        const [emotion, motion] = LEGACY_STATES[state];
        expect(svg().dataset.emotion).toBe(emotion);
        expect(svg().dataset.motion).toBe(motion);
    });

    it('у каждого движения свои keyframes в CSS (не псевдонимы одного прыжка)', () => {
        const used = new Map<string, string[]>();
        for (const motion of MASCOT_MOTIONS) {
            const rules = [...css.matchAll(new RegExp(`\\[data-motion="${motion}"\\][^{]*{[^}]*animation:\\s*([\\w-]+)`, 'g'))].map((m) => m[1]);
            expect(rules.length, motion).toBeGreaterThan(0);
            used.set(motion, rules.sort());
        }
        // Набор анимаций у разных движений не совпадает.
        const signatures = [...used.values()].map((v) => v.join('+'));
        expect(new Set(signatures).size).toBe(MASCOT_MOTIONS.length);
        // И каждая упомянутая анимация определена.
        for (const name of new Set(signatures.flatMap((x) => x.split('+')))) {
            expect(css, name).toContain(`@keyframes ${name} `);
        }
    });

    it('каталог не меньше требований: 9 палитр, 8 стилей, 30+ выражений, 25+ движений', () => {
        expect(MASCOT_PALETTES).toHaveLength(9);
        expect(MASCOT_STYLES).toHaveLength(8);
        expect(MASCOT_EXPRESSIONS.length).toBeGreaterThanOrEqual(30);
        expect(MASCOT_MOTIONS.length).toBeGreaterThanOrEqual(25);
    });

    it('каждое выражение отрисовано по-своему (а не только подписано)', () => {
        const seen = new Map<string, string>();
        for (const emotion of MASCOT_EXPRESSIONS) {
            act(() => root.render(<Chubzik emotion={emotion} still decorative />));
            const face = svg().querySelector('.ck-root')!.innerHTML;
            expect(seen.get(face), `${emotion} совпадает с ${seen.get(face)}`).toBeUndefined();
            seen.set(face, emotion);
        }
    });

    it.each([['palette', MASCOT_PALETTES], ['style', MASCOT_STYLES]] as const)('каждый вариант %s выглядит по-своему', (prop, values) => {
        const seen = new Set<string>();
        for (const v of values) {
            act(() => root.render(<Chubzik {...{ [prop]: v }} still decorative />));
            seen.add(svg().querySelector('.ck-root')!.innerHTML);
        }
        expect(seen.size).toBe(values.length);
    });

    it('у реквизита и движения с реквизитом — отдельная отрисовка', () => {
        const seen = new Set<string>();
        for (const a of MASCOT_ACTIVITIES) {
            act(() => root.render(<Chubzik activity={a} still decorative />));
            seen.add(svg().querySelector('.ck-root')!.innerHTML);
        }
        expect(seen.size).toBe(MASCOT_ACTIVITIES.length);
    });

    it('prefers-reduced-motion и настройка аккаунта отключают все анимации', () => {
        expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*{\s*\.chubzik \* { animation: none !important; }/);
        expect(css).toContain('.chubzik[data-animated="false"] * { animation: none !important; }');
    });

    it('настройки аккаунта: палитра, стиль и анимации по умолчанию берутся из контекста', () => {
        act(() => root.render(
            <MascotAppearanceContext.Provider value={{ palette: 'ginger', style: 'emo', animations: false }}>
                <Chubzik />
            </MascotAppearanceContext.Provider>,
        ));
        expect(svg().dataset.palette).toBe('ginger');
        expect(svg().dataset.style).toBe('emo');
        expect(svg().dataset.animated).toBe('false');
        expect(svg().dataset.paused).toBe('true');
    });

    it('проп переопределяет настройки аккаунта (галерея, превью)', () => {
        act(() => root.render(
            <MascotAppearanceContext.Provider value={{ palette: 'ginger', style: 'emo', animations: false }}>
                <Chubzik palette="ocean" style="space" animate />
            </MascotAppearanceContext.Provider>,
        ));
        expect(svg().dataset.palette).toBe('ocean');
        expect(svg().dataset.style).toBe('space');
        expect(svg().dataset.animated).toBe('true');
    });

    it('декоративный Чубзик скрыт от экранных дикторов', () => {
        act(() => root.render(<Chubzik state="happy" decorative />));
        expect(svg().getAttribute('aria-hidden')).toBe('true');
        expect(svg().getAttribute('role')).toBeNull();
    });

    it('пауза вне экрана и на скрытой вкладке', () => {
        act(() => root.render(<Chubzik state="waving" />));
        expect(svg().dataset.paused).toBe('false');
        act(() => ioCallbacks.forEach((cb) => cb([{ isIntersecting: false }])));
        expect(svg().dataset.paused).toBe('true');
        act(() => ioCallbacks.forEach((cb) => cb([{ isIntersecting: true }])));
        expect(svg().dataset.paused).toBe('false');
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(svg().dataset.paused).toBe('true');
        hidden.mockRestore();
    });

    it.each(SUPPORTED_LOCALES)('%s: подписи состояний переведены', async (locale) => {
        await changeLocale(locale);
        act(() => root.render(<Chubzik state="thinking" />));
        const label = svg().getAttribute('aria-label')!;
        expect(label).not.toMatch(/states\./);
        if (locale !== 'ru') expect(label).not.toMatch(/[А-Яа-я]/);
    });

    it('без знаков «+» на персонаже V2 (утверждённый дизайн)', () => {
        for (const emotion of MASCOT_EXPRESSIONS) {
            act(() => root.render(<Chubzik emotion={emotion} still />));
            // Плюс рисовался как пара перпендикулярных отрезков V…H.
            expect(container.innerHTML).not.toMatch(/V\d+ M\d+ \d+ H/);
            expect(findPlusSigns(svg()), emotion).toEqual([]);
        }
    });

    it('детектор «+» находит настоящий плюс (самопроверка)', () => {
        const box = document.createElement('div');
        box.innerHTML = '<svg><path d="M100 60 L100 80 M90 70 L110 70"/></svg>';
        expect(findPlusSigns(box)).toEqual(['100,70']);
    });

    it.each(['teal', 'orange', 'midnight'] as const)('старые id палитр (%s) и variant="emo" продолжают работать', (palette) => {
        act(() => root.render(<Chubzik palette={palette} variant="emo" still />));
        expect(svg().dataset.palette).toBe(LEGACY_PALETTES[palette]);
        expect(svg().dataset.style).toBe('emo');
        expect(svg().dataset.paused).toBe('true');
        expect(svg().querySelector('.ck-tuft')).not.toBeNull();
        expect(svg().querySelector('.ck-style-emo')).not.toBeNull();
    });

    it('ни у одной части нет атрибута transform — иначе CSS transform-origin сдвигал бы их повторно', () => {
        for (const motion of MASCOT_MOTIONS) {
            act(() => root.render(<Chubzik motion={motion} style="emo" />));
            expect(svg().querySelectorAll('[transform]'), motion).toHaveLength(0);
        }
        for (const emotion of MASCOT_EXPRESSIONS) {
            act(() => root.render(<Chubzik emotion={emotion} />));
            expect(svg().querySelectorAll('[transform]'), emotion).toHaveLength(0);
        }
    });

    it('без inline-стилей и <style> — совместимо с CSP style-src без unsafe-inline', () => {
        for (const style of MASCOT_STYLES) {
            act(() => root.render(<Chubzik style={style} motion="read" />));
            expect(svg().querySelectorAll('[style], style'), style).toHaveLength(0);
        }
    });

    it('id внутри SVG уникальны у двух Чубзиков на одной странице и годятся для url(#…)', () => {
        act(() => root.render(<><Chubzik /><Chubzik /></>));
        const ids = [...container.querySelectorAll('[id]')].map((e) => e.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
        const refs = [...container.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
        for (const r of refs) expect(ids).toContain(r);
    });

    it('иконка — упрощённая голова: без лапок, реквизита и меток', () => {
        act(() => root.render(<Chubzik form="icon" motion="read" emotion="love" />));
        expect(svg().dataset.form).toBe('icon');
        expect(svg().querySelector('.ck-paws, .ck-prop, .ck-mark, .ck-haunches')).toBeNull();
        expect(svg().querySelector('.ck-tuft')).not.toBeNull();
        expect(svg().querySelectorAll('.ck-whiskers path')).toHaveLength(4); // по два уса
    });

    it('isChubzikState отсекает неизвестные значения с сервера', () => {
        expect(isChubzikState('pointing')).toBe(true);
        expect(isChubzikState('dancing')).toBe(false);
        expect(isChubzikState(undefined)).toBe(false);
    });
});

describe('HintDemo на лендинге', () => {
    const q = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const type = (value: string) => {
        const input = q('hint-demo-input') as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    const submit = () => act(() => { q('hint-demo-check')!.click(); });

    it('поле пустое при первом показе — ответ не подставлен', () => {
        act(() => root.render(<HintDemo />));
        expect((q('hint-demo-input') as HTMLInputElement).value).toBe('');
        expect(q('hint-demo-feedback')!.textContent).toBe('');
        expect(container.textContent).not.toMatch(/x\s*=\s*5\b/);
    });

    it('неверный ответ — поддержка без ответа; верный — похвала и смена позы Чубзика', () => {
        vi.useFakeTimers();
        act(() => root.render(<HintDemo />));
        type('7');
        submit();
        expect(q('hint-demo-feedback')!.querySelector('[data-feedback]')!.getAttribute('data-feedback')).toBe('wrong');
        expect(svg().dataset.emotion).toBe('encouraging');
        act(() => { vi.advanceTimersByTime(3000); });
        expect(svg().dataset.emotion).toBe('focused'); // реакция закончилась — спокойная поза
        type('x = 15/3');
        submit();
        expect(q('hint-demo-feedback')!.querySelector('[data-feedback]')!.getAttribute('data-feedback')).toBe('right');
        expect(svg().dataset.motion).toBe('celebrate');
        vi.useRealTimers();
    });

    it('подсказки по одной, не больше трёх, сброс возвращает начальное состояние', () => {
        act(() => root.render(<HintDemo />));
        for (let i = 1; i <= 4; i++) act(() => { q('hint-demo-hint')!.click(); });
        expect(q('hint-demo-hints')!.querySelectorAll('li')).toHaveLength(3);
        expect((q('hint-demo-hint') as HTMLButtonElement).disabled).toBe(true);
        act(() => { q('hint-demo-reset')!.click(); });
        expect(q('hint-demo-hints')).toBeNull();
        expect((q('hint-demo-input') as HTMLInputElement).value).toBe('');
    });

    it.each(SUPPORTED_LOCALES)('%s: подсказки и отзывы не раскрывают ответ (нет цифр)', async (locale) => {
        await changeLocale(locale);
        act(() => root.render(<HintDemo />));
        for (let i = 0; i < 3; i++) act(() => { q('hint-demo-hint')!.click(); });
        type('7');
        submit();
        const parts = [...q('hint-demo-feedback')!.querySelectorAll('[data-feedback], [data-hint-text]')].map((e) => e.textContent!);
        expect(parts).toHaveLength(4);
        const text = parts.join(' ');
        expect(text.length).toBeGreaterThan(20);
        expect(text).not.toMatch(/[0-9]/);
        expect(text).not.toMatch(/translation|demo\./);
    });

    it('проверка ответа принимает равносильные записи', () => {
        expect(checkDemoAnswer('5')).toBe('right');
        expect(checkDemoAnswer(' x=5 ')).toBe('right');
        expect(checkDemoAnswer('5,0')).toBe('right');
        expect(checkDemoAnswer('15/3')).toBe('right');
        expect(checkDemoAnswer('25/3')).toBe('wrong');
        expect(checkDemoAnswer('')).toBe('empty');
        expect(checkDemoAnswer('пять')).toBe('invalid');
        expect(checkDemoAnswer('5/0')).toBe('invalid');
    });
});
