// src/components/mascot/Chubzik.tsx
//
// Единственный рендерер Чубзика V2 (docs/MASCOT_SYSTEM.md). Всё — в одном
// компоненте и одних данных (catalog.ts), поэтому персонаж одинаков в шапке,
// на лендинге, в помощнике, в профиле, в favicon и в статичных SVG из
// docs/brand (scripts/export-brand.tsx рендерит этот же код).
//
// Слои: тело (палитра) → стиль → лицо (выражение) → реквизит (активность) →
// метки. Движение — CSS-анимация в chubzik.css по data-motion; только
// transform/opacity, пауза вне экрана и при скрытой вкладке, отключается
// настройкой аккаунта и prefers-reduced-motion.
//
// У каждой подвижной части — своя группа <g> (корпус, голова, уши, хохолок,
// глаза, взгляд, рот, лапки, реквизит): анимации разных частей не спорят за
// один transform. Группы ck-follow-* и ck-frame — для слоя путешествия
// (journey): запаздывание ушей и хохолка в пути и плавный переход к голове
// в шапке; у остальных Чубзиков они ничего не меняют.
//
// Смена выражения — через короткое моргание: глаза и рот на 90 мс
// прикрываются, под ними меняется рисунок, затем открываются. Несовместимые
// формы не «переливаются» друг в друга и не накладываются.
//
// Палитра, стиль и флаг анимаций по умолчанию берутся из настроек аккаунта
// (MascotAppearanceContext); проп переопределяет их — для галереи, превью
// в профиле и статичного брендинга.
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useMotion';
import { useTranslation } from 'react-i18next';
import './chubzik.css';

import {
    EXPRESSIONS, LEGACY_PALETTES, LEGACY_STATES, MASCOT_VIEWBOX, MOTIONS, PALETTE_COLORS,
    isMascotPalette, type MarkKind, type MascotActivity, type MascotExpression, type MascotMotion,
    type MascotPalette, type MascotStyle, type PoseKind,
} from './catalog';
import type { ChubzikState } from './chubzikStates';
import {
    Body, Ears, Face, Haunches, Mark, Paws, Prop, Shadow, StyleBody, StyleHead, Tuft, Whiskers,
} from './parts';
import { useMascotAppearance } from '../../features/mascot/appearanceContext';

/** Ставит анимацию на паузу, когда элемент вне экрана или вкладка скрыта. */
function useInViewport<T extends Element>(ref: React.RefObject<T | null>, enabled: boolean): boolean {
    const [visible, setVisible] = useState(true);
    useEffect(() => {
        const el = ref.current;
        if (!enabled || !el || typeof IntersectionObserver === 'undefined') return;
        const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0 });
        io.observe(el);
        return () => io.disconnect();
    }, [ref, enabled]);
    const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
    useEffect(() => {
        if (!enabled) return;
        const onChange = () => setPageVisible(!document.hidden);
        document.addEventListener('visibilitychange', onChange);
        return () => document.removeEventListener('visibilitychange', onChange);
    }, [enabled]);
    return visible && pageVisible;
}

export interface ChubzikProps {
    emotion?: MascotExpression;
    motion?: MascotMotion;
    /** Реквизит; по умолчанию — тот, что берёт движение (чтение → книга). */
    activity?: MascotActivity;
    palette?: MascotPalette | 'teal' | 'orange' | 'midnight';
    style?: MascotStyle;
    /** full — персонаж целиком; icon — упрощённая голова для шапки и favicon. */
    form?: 'full' | 'icon';
    /** @deprecated старое API: состояние = выражение + движение. */
    state?: ChubzikState;
    /** @deprecated старое API: 'emo' = style="emo". */
    variant?: 'classic' | 'emo';
    size?: number;
    label?: string;
    decorative?: boolean;
    /** Без анимации (экспорт, печать, favicon). */
    still?: boolean;
    /** Принудительно включить/выключить анимацию поверх настройки аккаунта. */
    animate?: boolean;
    className?: string;
    /** Чубзик слоя путешествия: включает --ck-follow и --ck-compact (chubzik.css). */
    journey?: boolean;
}

/** Длительность «закрытия» глаз при смене выражения и их открытия, мс. */
const FACE_OUT_MS = 90;
const FACE_IN_MS = 160;

/** Делает id из useId() пригодным для url(#…) (в React 19 в нём есть «:» и ««»»). */
const safeId = (raw: string) => `ck${raw.replace(/[^A-Za-z0-9_-]/g, '')}`;

const Chubzik = forwardRef<SVGSVGElement | null, ChubzikProps>(function Chubzik({
    emotion, motion, activity, palette, style, form = 'full', state, variant,
    size = 160, label, decorative = false, still = false, animate, className = '', journey = false,
}, forwarded) {
    const { t } = useTranslation('mascot');
    const prefs = useMascotAppearance();
    const ref = useRef<SVGSVGElement>(null);
    useImperativeHandle(forwarded, () => ref.current as SVGSVGElement, []);
    const clipId = safeId(useId());

    const legacy = state ? LEGACY_STATES[state] : undefined;
    const expr: MascotExpression = emotion ?? legacy?.[0] ?? 'neutral';
    const mot: MascotMotion = motion ?? legacy?.[1] ?? 'idle';
    const pal: MascotPalette = palette
        ? (isMascotPalette(palette) ? palette : LEGACY_PALETTES[palette] ?? 'classic')
        : prefs.palette;
    const sty: MascotStyle = style ?? (variant === 'emo' ? 'emo' : variant === 'classic' ? 'classic' : prefs.style);
    const icon = form === 'icon';

    const animated = !still && (animate ?? prefs.animations);
    const active = useInViewport(ref, animated);
    const reduced = useReducedMotion();

    // Смена выражения через моргание: пока глаза прикрыты, рисуется прежнее
    // выражение (swapFrom), потом — новое с открытием (opening).
    const [prevExpr, setPrevExpr] = useState(expr);
    const [swapFrom, setSwapFrom] = useState<MascotExpression | null>(null);
    const [opening, setOpening] = useState(false);
    if (expr !== prevExpr) {
        setPrevExpr(expr);
        // Анимация выключена или Чубзик не виден — сразу новое лицо.
        setSwapFrom(animated && active && !reduced ? (swapFrom ?? prevExpr) : null);
    }
    useEffect(() => {
        if (!swapFrom) return;
        const t = window.setTimeout(() => { setSwapFrom(null); setOpening(true); }, FACE_OUT_MS);
        return () => window.clearTimeout(t);
    }, [swapFrom]);
    useEffect(() => {
        if (!opening) return;
        const t = window.setTimeout(() => setOpening(false), FACE_IN_MS);
        return () => window.clearTimeout(t);
    }, [opening]);
    const faceExpr = swapFrom ?? expr;

    const c = PALETTE_COLORS[pal];
    const ex = EXPRESSIONS[faceExpr];
    const mv = MOTIONS[mot];
    const pose: PoseKind = ex.pose !== 'rest' ? ex.pose : (('pose' in mv && mv.pose) || 'rest');
    const mark: MarkKind = ex.mark !== 'none' ? ex.mark : (('mark' in mv && mv.mark) || 'none');
    const prop: MascotActivity = activity ?? mv.activity;

    const a11y = decorative
        ? { 'aria-hidden': true as const }
        : { role: 'img' as const, 'aria-label': label ?? (state ? t(`states.${state}`) : t('alt')) };

    const viewBox = icon ? '10 6 220 220' : `0 0 ${MASCOT_VIEWBOX} ${MASCOT_VIEWBOX}`;

    return (
        <svg
            ref={ref}
            xmlns="http://www.w3.org/2000/svg"
            viewBox={viewBox}
            width={size}
            height={size}
            className={`chubzik ${className}`}
            data-testid="chubzik"
            data-state={state ?? undefined}
            data-emotion={expr}
            data-motion={mot}
            data-activity={prop}
            data-palette={pal}
            data-style={sty}
            data-form={form}
            data-animated={animated ? 'true' : 'false'}
            data-paused={!animated || !active ? 'true' : 'false'}
            data-face={swapFrom ? 'out' : opening ? 'in' : undefined}
            data-journey={journey ? 'true' : undefined}
            focusable="false"
            {...a11y}
        >
            <g className="ck-frame">
                <g className="ck-root">
                    {!icon && <g className="ck-full-only"><Shadow c={c} /></g>}
                    <g className="ck-figure">
                        {!icon && <g className="ck-full-only"><Haunches c={c} /></g>}
                        <g className="ck-follow-ears"><Ears c={c} /></g>
                        <Body c={c} clipId={clipId} />
                        {!icon && <g className="ck-full-only"><StyleBody style={sty} c={c} /></g>}
                        <g className="ck-head">
                            <Whiskers c={c} />
                            <Face eyes={ex.eyes} brows={ex.brows} mouth={ex.mouth} cheeks={ex.cheeks} c={c} />
                            <g className="ck-follow-tuft"><Tuft c={c} /></g>
                            <StyleHead style={sty} c={c} icon={icon} />
                        </g>
                        {!icon && (
                            <g className="ck-full-only">
                                <Prop kind={prop} c={c} layer="back" />
                                {pose === 'hold' && mark === 'hearts' && (
                                    <path className="ck-held-heart" d="M120 224 C94 206 98 184 120 196 C142 184 146 206 120 224 Z" fill="#F2546B" stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                                )}
                                <Paws pose={pose} c={c} />
                                <Prop kind={prop} c={c} layer="front" />
                            </g>
                        )}
                    </g>
                    {!icon && <g className="ck-full-only"><Mark kind={mark} c={c} /></g>}
                </g>
            </g>
        </svg>
    );
});

export default Chubzik;
