// src/components/mascot/parts.tsx
//
// Геометрия Чубзика V2 (утверждённый эталон: src/assets/reference/).
// Холст 240×240. Круглое кремовое тело-голова, высокие уши, хохолок из двух
// лопастей, зачёсанный вправо, большие круглые глаза с бирюзовой радужкой,
// маленький нос и рот «:3», персиковые щёки, по ДВА уса с каждой стороны,
// округлые лапки цвета хохолка. Знаков «+» нет нигде.
//
// Правила, которые держат CSS-анимацию и CSP в порядке:
//  • ни у одного элемента нет атрибута transform (центры трансформаций
//    задаёт chubzik.css в координатах viewBox — иначе они складывались бы);
//  • никаких <style> и style="" — только атрибуты презентации;
//  • левая и правая половины строятся одной функцией с зеркалированием.
import type { ReactNode } from 'react';
import {
    MARK_COLORS as M, type BrowKind, type CheekKind, type EyeKind, type MarkKind, type MascotActivity,
    type MascotColors, type MascotStyle, type MouthKind, type PoseKind,
} from './catalog';

const CX = 120;
/** Зеркальное отражение x относительно оси персонажа. */
const mx = (x: number) => 2 * CX - x;
/** Отражает абсолютный путь из команд M/L/Q/C/Z (числа идут парами x y). */
function mirrorPath(d: string): string {
    let i = 0;
    return d.replace(/-?\d+(?:\.\d+)?/g, (n) => (i++ % 2 === 0 ? String(+(2 * CX - Number(n)).toFixed(2)) : n));
}
const both = (d: string) => [d, mirrorPath(d)];

const MOUTH = '#E8707F';
const TONGUE = '#F7A3AF';
const SW = 6; // толщина контура

// ---------------------------------------------------------------- тело

const EAR = 'M40 124 C32 94 34 62 48 40 C72 42 96 52 116 70 Z';
const EAR_INNER = 'M54 102 C50 84 52 66 58 54 C72 56 86 62 98 72 Z';
const TUFT = 'M98 76 C92 56 100 36 120 24 C132 16 146 14 154 18 C142 22 135 30 134 40 C143 30 157 26 170 30 C161 36 155 46 153 58 C151 68 147 74 141 78 C127 84 111 84 98 76 Z';
const TUFT_SHINE = 'M110 60 C111 48 118 38 130 31';

const BODY = { cx: CX, cy: 142, rx: 84, ry: 80 };

export function Ears({ c }: { c: MascotColors }) {
    return (
        <g className="ck-ears">
            {both(EAR).map((d, i) => (
                <g key={i} className={i ? 'ck-ear-r' : 'ck-ear-l'}>
                    <path d={d} fill={c.accent} stroke={c.outline} strokeWidth={SW} strokeLinejoin="round" />
                    <path d={i ? mirrorPath(EAR_INNER) : EAR_INNER} fill={c.accentLight} opacity="0.85" />
                </g>
            ))}
        </g>
    );
}

export function Haunches({ c }: { c: MascotColors }) {
    return (
        <g className="ck-haunches">
            {[52, mx(52)].map((x) => (
                <ellipse key={x} cx={x} cy={198} rx={26} ry={21} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
            ))}
        </g>
    );
}

export function Body({ c, clipId }: { c: MascotColors; clipId: string }) {
    const { cx, cy, rx, ry } = BODY;
    return (
        <g className="ck-body">
            <clipPath id={clipId}>
                <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
            </clipPath>
            <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={c.shade} />
            {/* Светлая часть смещена влево-вверх — остаётся мягкая тень справа снизу. */}
            <ellipse cx={cx - 12} cy={cy - 14} rx={rx - 2} ry={ry - 4} fill={c.body} clipPath={`url(#${clipId})`} />
            <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke={c.outline} strokeWidth={SW + 1} />
        </g>
    );
}

export function Tuft({ c }: { c: MascotColors }) {
    return (
        <g className="ck-tuft">
            <path d={TUFT} fill={c.accent} stroke={c.outline} strokeWidth={SW} strokeLinejoin="round" />
            <path d={TUFT_SHINE} fill="none" stroke={c.accentLight} strokeWidth="5" strokeLinecap="round" />
        </g>
    );
}

export function Whiskers({ c }: { c: MascotColors }) {
    return (
        <g className="ck-whiskers" stroke={c.whisker} strokeWidth="5" strokeLinecap="round">
            {[...both('M16 150 L54 155'), ...both('M18 172 L54 167')].map((d) => <path key={d} d={d} />)}
        </g>
    );
}

export function Shadow({ c }: { c: MascotColors }) {
    return <ellipse className="ck-shadow" cx={CX} cy={229} rx={80} ry={7} fill={c.outline} opacity="0.13" />;
}

// ---------------------------------------------------------------- глаза

const EYE = { l: 86, r: 154, y: 136, r0: 26 };

function Highlights({ x, y, c, big = false }: { x: number; y: number; c: MascotColors; big?: boolean }) {
    return (
        <>
            <circle cx={x + 6} cy={y - 8} r={big ? 8.5 : 7} fill={c.highlight} />
            <circle cx={x - 7} cy={y + 7} r={big ? 4 : 3} fill={c.highlight} opacity="0.9" />
        </>
    );
}

/**
 * Веко: часть глаза над хордой закрашена цветом тела, по хорде — линия века.
 * yl / yr — высота концов хорды относительно центра глаза (минус — выше),
 * bulge — прогиб хорды вниз (плюс) или вверх (минус).
 */
function Lid({ x, y, c, yl, yr, bulge = 0 }: { x: number; y: number; c: MascotColors; yl: number; yr: number; bulge?: number }) {
    const R = EYE.r0 + 3.5; // перекрываем и обводку радужки
    const xl = x - Math.sqrt(R * R - yl * yl), xr = x + Math.sqrt(R * R - yr * yr);
    const mid = (yl + yr) / 2 + bulge;
    const f = (n: number) => +n.toFixed(2);
    return (
        <>
            <path d={`M${f(xl)} ${f(y + yl)} A${R} ${R} 0 0 1 ${f(xr)} ${f(y + yr)} Q${x} ${f(y + mid + bulge)} ${f(xl)} ${f(y + yl)} Z`} fill={c.body} />
            <path d={`M${f(xl + 2)} ${f(y + yl)} Q${x} ${f(y + mid + bulge)} ${f(xr - 2)} ${f(y + yr)}`} fill="none" stroke={c.line} strokeWidth="5" strokeLinecap="round" />
        </>
    );
}

/** Четырёхлучевая искра. */
function spark(x: number, y: number, r: number): string {
    const k = r * 0.28;
    return `M${x} ${y - r} Q${x + k} ${y - k} ${x + r} ${y} Q${x + k} ${y + k} ${x} ${y + r} Q${x - k} ${y + k} ${x - r} ${y} Q${x - k} ${y - k} ${x} ${y - r} Z`;
}
function heart(x: number, y: number, s: number): string {
    return `M${x} ${y + s * 0.9} C${x - s * 1.4} ${y} ${x - s} ${y - s * 1.1} ${x} ${y - s * 0.4} C${x + s} ${y - s * 1.1} ${x + s * 1.4} ${y} ${x} ${y + s * 0.9} Z`;
}

function Eye({ kind, side, c }: { kind: EyeKind; side: 'l' | 'r'; c: MascotColors }) {
    const x = side === 'l' ? EYE.l : EYE.r;
    const y = EYE.y;
    const dir = side === 'l' ? 1 : -1; // к центру лица
    const ring = (r = EYE.r0) => <circle cx={x} cy={y} r={r} fill={c.iris} stroke={c.outline} strokeWidth="5" />;
    const stroke = { fill: 'none', stroke: c.line, strokeWidth: 6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

    switch (kind) {
        case 'open':
        case 'lookUp':
        case 'lookSide':
        case 'sparkle':
        case 'teary': {
            const ox = kind === 'lookSide' ? 7 : 0;
            const oy = kind === 'lookUp' ? -7 : 2;
            return (
                <>
                    {ring()}
                    <circle cx={x + ox} cy={y + oy} r={17} fill={c.pupil} />
                    <Highlights x={x + ox} y={y + oy} c={c} big={kind === 'teary' || kind === 'sparkle'} />
                    {kind === 'sparkle' && <path d={spark(x - 8 + ox, y - 4 + oy, 6)} fill={c.highlight} />}
                    {kind === 'teary' && <path d={`M${x - 18} ${y + 16} Q${x} ${y + 26} ${x + 18} ${y + 16}`} fill="none" stroke={M.tear} strokeWidth="5" strokeLinecap="round" />}
                </>
            );
        }
        case 'wide':
            return (
                <>
                    <circle cx={x} cy={y} r={EYE.r0} fill={c.highlight} stroke={c.outline} strokeWidth="5" />
                    <circle cx={x} cy={y} r={13} fill={c.iris} />
                    <circle cx={x} cy={y} r={8} fill={c.pupil} />
                    <circle cx={x + 4} cy={y - 5} r={3.5} fill={c.highlight} />
                </>
            );
        case 'blank':
            return (
                <>
                    <circle cx={x} cy={y} r={22} fill={c.highlight} stroke={c.line} strokeWidth="5" />
                    <circle cx={x} cy={y} r={3.5} fill={c.line} />
                </>
            );
        case 'squint':
            return (
                <>
                    <circle cx={x} cy={y + 2} r={17} fill={c.iris} stroke={c.outline} strokeWidth="5" />
                    <circle cx={x} cy={y + 3} r={10} fill={c.pupil} />
                    <circle cx={x + 4} cy={y - 2} r={3.5} fill={c.highlight} />
                </>
            );
        case 'droop':
        case 'heavy':
        case 'halfFlat':
        case 'focused':
        case 'angry':
        case 'soft': {
            // Концы хорды века относительно центра глаза (dir — к центру лица).
            const L: Record<string, [number, number, number]> = {
                droop: dir > 0 ? [-2, -18, 0] : [-18, -2, 0],   // внешний угол опущен
                heavy: [-2, -2, 4],
                halfFlat: [-3, -3, 0],
                focused: [-11, -11, 0],
                angry: dir > 0 ? [-18, -2, 0] : [-2, -18, 0],   // внутренний угол опущен
                soft: [-6, -6, 6],
            };
            const [yl, yr, bulge] = L[kind];
            const oy = kind === 'droop' || kind === 'heavy' || kind === 'soft' ? 5 : 2;
            return (
                <>
                    {ring()}
                    <circle cx={x} cy={y + oy} r={kind === 'focused' ? 14 : 17} fill={c.pupil} />
                    <circle cx={x + 6} cy={y + oy + 4} r={4} fill={c.highlight} />
                    <Lid x={x} y={y} c={c} yl={yl} yr={yr} bulge={bulge} />
                </>
            );
        }
        case 'happy':
            return <path d={`M${x - 17} ${y + 5} Q${x} ${y - 16} ${x + 17} ${y + 5}`} {...stroke} />;
        case 'content':
            return <path d={`M${x - 16} ${y + 2} Q${x} ${y - 7} ${x + 16} ${y + 2}`} {...stroke} />;
        case 'closed':
            return <path d={`M${x - 17} ${y - 2} Q${x} ${y + 13} ${x + 17} ${y - 2}`} {...stroke} />;
        case 'sleepy':
            return (
                <>
                    <path d={`M${x - 17} ${y + 2} Q${x} ${y + 8} ${x + 17} ${y + 2}`} {...stroke} />
                    <path d={`M${x - 15} ${y - 6} L${x + 15} ${y - 6}`} {...stroke} strokeWidth={4} opacity="0.55" />
                </>
            );
        case 'crying':
            return <path d={`M${x - 17} ${y} Q${x} ${y - 9} ${x + 17} ${y}`} {...stroke} strokeWidth={7} />;
        case 'squeeze':
            return <path d={`M${x - 14 * dir} ${y - 11} L${x + 12 * dir} ${y} L${x - 14 * dir} ${y + 11}`} {...stroke} />;
        case 'dots':
            return (
                <>
                    <path d={`M${x - 15} ${y - 9} L${x + 15} ${y - 9}`} {...stroke} strokeWidth={5} />
                    <circle cx={x} cy={y + 3} r={5.5} fill={c.line} />
                </>
            );
        case 'star':
            return (
                <>
                    <circle cx={x} cy={y} r={EYE.r0 - 1} fill={c.pupil} stroke={c.outline} strokeWidth="4" />
                    <path d={spark(x, y, 17)} fill={M.yellow} />
                </>
            );
        case 'heart':
            return <path d={heart(x, y + 1, 18)} fill={M.heart} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />;
        case 'spiral':
            return (
                <>
                    <circle cx={x} cy={y} r={EYE.r0 - 2} fill={c.highlight} stroke={c.line} strokeWidth="5" />
                    <path d={`M${x} ${y} Q${x + 6} ${y - 1} ${x + 5} ${y + 5} Q${x} ${y + 12} ${x - 8} ${y + 4} Q${x - 13} ${y - 8} ${x} ${y - 12} Q${x + 15} ${y - 11} ${x + 15} ${y + 3}`} fill="none" stroke={c.line} strokeWidth="3.5" strokeLinecap="round" />
                </>
            );
        case 'sunglasses':
            return null; // рисуются одной деталью в <Face>
    }
}

function Brows({ kind, c }: { kind: BrowKind; c: MascotColors }) {
    if (kind === 'none') return null;
    const y = EYE.y - 36;
    const one = (x: number, dir: 1 | -1, k: BrowKind) => {
        // dir: +1 — левая бровь (внутренний край справа)
        const a = x - 13 * dir, b = x + 13 * dir;
        switch (k) {
            case 'raised': return `M${a} ${y} Q${x} ${y - 9} ${b} ${y}`;
            case 'worried': return `M${a} ${y + 2} L${b} ${y - 7}`;
            case 'angry': return `M${a} ${y - 6} L${b} ${y + 5}`;
            case 'focused': return `M${a} ${y + 4} L${b} ${y + 6}`;
            case 'flat': return `M${a} ${y + 1} L${b} ${y + 1}`;
            default: return '';
        }
    };
    const left = kind === 'oneRaised' ? one(EYE.l, 1, 'raised') : one(EYE.l, 1, kind);
    const right = kind === 'oneRaised' ? one(EYE.r, -1, 'flat') : one(EYE.r, -1, kind);
    return (
        <g className="ck-brows" fill="none" stroke={c.line} strokeWidth="5" strokeLinecap="round">
            <path d={left} />
            <path d={right} />
        </g>
    );
}

function Mouth({ kind, c }: { kind: MouthKind; c: MascotColors }) {
    const s = { fill: 'none', stroke: c.line, strokeWidth: 4.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
    const open = (d: string, tongue?: [number, number, number, number]) => (
        <>
            <path d={d} fill={MOUTH} stroke={c.line} strokeWidth="4" strokeLinejoin="round" />
            {tongue && <ellipse cx={tongue[0]} cy={tongue[1]} rx={tongue[2]} ry={tongue[3]} fill={TONGUE} />}
        </>
    );
    switch (kind) {
        case 'cat': return <path d="M120 156 L120 160 M107 158 Q111 167 120 160 Q129 167 133 158" {...s} />;
        case 'smileSoft': return <path d="M109 160 Q120 170 131 160" {...s} />;
        case 'smile': return open('M108 158 Q120 160 132 158 Q131 175 120 175 Q109 175 108 158 Z', [120, 170, 6, 3.5]);
        case 'grin': return open('M104 157 Q120 161 136 157 Q134 180 120 180 Q106 180 104 157 Z', [120, 174, 8, 4.5]);
        case 'laugh': return open('M100 156 Q120 160 140 156 Q139 185 120 185 Q101 185 100 156 Z', [120, 178, 10, 5.5]);
        case 'o': return <ellipse cx={120} cy={167} rx={6} ry={7} fill={MOUTH} stroke={c.line} strokeWidth="4" />;
        case 'tinyO': return <ellipse cx={124} cy={165} rx={4} ry={4.5} fill={MOUTH} stroke={c.line} strokeWidth="3.5" />;
        case 'bigO': return <ellipse cx={120} cy={171} rx={10} ry={13} fill={MOUTH} stroke={c.line} strokeWidth="4" />;
        case 'yawn': return open('M111 162 Q120 156 129 162 Q130 182 120 182 Q110 182 111 162 Z', [120, 177, 6, 3.5]);
        case 'wail': return open('M105 176 Q120 152 135 176 Q120 171 105 176 Z');
        case 'flat': return <path d="M110 165 L130 165" {...s} />;
        case 'frown': return <path d="M109 170 Q120 159 131 170" {...s} />;
        case 'wavy': return <path d="M104 167 Q109 161 114 167 Q119 173 124 167 Q129 161 134 167" {...s} />;
        case 'smirk': return <path d="M108 166 Q122 169 133 158" {...s} />;
        case 'pout': return <path d="M116 159 Q124 161 117 165 Q125 167 117 171" {...s} />;
        case 'gritted':
            return (
                <>
                    <rect x={104} y={157} width={32} height={15} rx={5} fill={c.highlight} stroke={c.line} strokeWidth="4" />
                    <path d="M104 164.5 Q120 166 136 164.5 M115 158 L115 171 M125 158 L125 171" fill="none" stroke={c.line} strokeWidth="2.5" />
                </>
            );
    }
}

function Cheeks({ kind, c }: { kind: CheekKind; c: MascotColors }) {
    if (kind === 'none') return null;
    const blush = kind === 'blush';
    return (
        <g className="ck-cheeks">
            {[68, mx(68)].map((x) => (
                <g key={x}>
                    <ellipse cx={x} cy={169} rx={blush ? 16 : 13} ry={blush ? 10 : 8.5} fill={c.cheek} opacity={blush ? 1 : 0.9} />
                    {blush && <path d={`M${x - 8} ${173} L${x - 4} ${165} M${x} ${173} L${x + 4} ${165} M${x + 8} ${173} L${x + 12} ${165}`} stroke={M.heart} strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />}
                </g>
            ))}
        </g>
    );
}

export function Face({ eyes, brows, mouth, cheeks, c }: {
    eyes: [EyeKind, EyeKind]; brows: BrowKind; mouth: MouthKind; cheeks: CheekKind; c: MascotColors;
}) {
    const glasses = eyes[0] === 'sunglasses';
    return (
        <g className="ck-face">
            <Cheeks kind={cheeks} c={c} />
            {/* ck-face-blink — прикрытие глаз и бровей при смене выражения,
                ck-gaze — мелкие движения взгляда в покое (chubzik.css). */}
            <g className="ck-face-blink">
                <g className="ck-gaze">
                    <g className="ck-eyes">
                        {glasses ? (
                            <g className="ck-sunglasses">
                                <path d="M56 124 L116 124 Q116 152 88 152 Q58 152 56 124 Z M124 124 L184 124 Q182 152 152 152 Q124 152 124 124 Z" fill={c.accessory} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                                <path d="M116 128 L124 128 M56 124 L40 120 M184 124 L200 120" stroke={c.outline} strokeWidth="5" strokeLinecap="round" />
                                <path d="M66 132 L80 132 M134 132 L148 132" stroke={c.highlight} strokeWidth="4" strokeLinecap="round" opacity="0.8" />
                            </g>
                        ) : (
                            <>
                                <g className="ck-eye ck-eye-l"><Eye kind={eyes[0]} side="l" c={c} /></g>
                                <g className="ck-eye ck-eye-r"><Eye kind={eyes[1]} side="r" c={c} /></g>
                            </>
                        )}
                    </g>
                </g>
                <Brows kind={brows} c={c} />
            </g>
            <path className="ck-nose" d="M113 149 Q120 145 127 149 Q124 156 120 157 Q116 156 113 149 Z" fill={c.line} />
            <g className="ck-mouth"><Mouth kind={mouth} c={c} /></g>
        </g>
    );
}

// ---------------------------------------------------------------- лапки

const pawRest = (x: number, c: MascotColors, cls: string) => (
    <g key={cls} className={cls}>
        <ellipse cx={x} cy={214} rx={23} ry={14} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
        <path d={`M${x - 6} ${206} L${x - 6} ${212} M${x + 6} ${206} L${x + 6} ${212}`} stroke={c.outline} strokeWidth="3" strokeLinecap="round" opacity="0.55" />
    </g>
);

/** Поднятая лапка с подушечками — машет, показывает, поднимает лампочку. */
function RaisedPaw({ c, side = 'r' }: { c: MascotColors; side?: 'l' | 'r' }) {
    const x = side === 'r' ? 196 : mx(196);
    return (
        <g className={`ck-paw-raise ck-paw-raise-${side}`}>
            <ellipse cx={x} cy={118} rx={18} ry={24} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
            <ellipse cx={x} cy={124} rx={8} ry={7} fill={c.accentLight} />
            {[-8, 0, 8].map((dx) => <circle key={dx} cx={x + dx} cy={108} r={3.4} fill={c.accentLight} />)}
        </g>
    );
}

export function Paws({ pose, c }: { pose: PoseKind; c: MascotColors }) {
    const L = 92, R = mx(92);
    switch (pose) {
        case 'raise':
            // Лапа в покое — «дублёр»: виден, только пока поднятая лапа выходит
            // из места покоя и возвращается в него (взмах), иначе скрыт.
            return <g className="ck-paws">{pawRest(L, c, 'ck-paw-l')}{pawRest(R, c, 'ck-paw-r ck-paw-standin')}<RaisedPaw c={c} /></g>;
        case 'cheer':
            return <g className="ck-paws"><RaisedPaw c={c} side="l" /><RaisedPaw c={c} /></g>;
        case 'chin':
            return (
                <g className="ck-paws">
                    <ellipse className="ck-paw-chin" cx={150} cy={186} rx={17} ry={19} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
                    {pawRest(L, c, 'ck-paw-l')}
                </g>
            );
        case 'hold':
            return (
                <g className="ck-paws">
                    {pawRest(84, c, 'ck-paw-l')}
                    {pawRest(mx(84), c, 'ck-paw-r')}
                </g>
            );
        case 'fist':
            return (
                <g className="ck-paws">
                    {pawRest(L, c, 'ck-paw-l')}
                    <g className="ck-paw-fist">
                        <circle cx={200} cy={170} r={15} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
                        <path d="M193 164 Q198 167 194 171 M193 172 Q198 175 194 179" fill="none" stroke={c.outline} strokeWidth="3" strokeLinecap="round" />
                    </g>
                </g>
            );
        case 'chest':
            return (
                <g className="ck-paws">
                    {pawRest(L, c, 'ck-paw-l')}
                    <ellipse className="ck-paw-chest" cx={140} cy={196} rx={17} ry={14} fill={c.accent} stroke={c.outline} strokeWidth={SW} />
                </g>
            );
        case 'cover':
            return (
                <g className="ck-paws">
                    {[96, mx(96)].map((x) => <ellipse key={x} cx={x} cy={178} rx={17} ry={15} fill={c.accent} stroke={c.outline} strokeWidth={SW} />)}
                </g>
            );
        default:
            return <g className="ck-paws">{pawRest(L, c, 'ck-paw-l')}{pawRest(R, c, 'ck-paw-r')}</g>;
    }
}

// ---------------------------------------------------------------- стили

/** Детали стиля поверх головы (рисуются после хохолка). */
export function StyleHead({ style, c, icon }: { style: MascotStyle; c: MascotColors; icon: boolean }) {
    const band = (color: string) => (
        <path d="M34 140 C30 0 210 0 206 140" fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" />
    );
    switch (style) {
        case 'emo':
            // Чёлка набок закрывает часть левого глаза — как на эталоне.
            return (
                <g className="ck-style ck-style-emo">
                    <path d="M150 74 C126 72 96 80 76 98 C64 110 58 124 60 140 C70 128 84 120 100 116 C96 124 94 130 96 136 C110 118 132 104 160 94 C158 86 156 80 150 74 Z" fill={c.accessory} stroke={c.outline} strokeWidth="5" strokeLinejoin="round" />
                    <path d="M86 108 C98 98 116 92 136 88" fill="none" stroke={c.accessoryLight} strokeWidth="4" strokeLinecap="round" />
                </g>
            );
        case 'developer':
            return (
                <g className="ck-style ck-style-developer">
                    {band(c.accessory)}
                    {[24, mx(24) - 22].map((x) => <rect key={x} x={x} y={122} width={22} height={40} rx={9} fill={c.accessory} stroke={c.outline} strokeWidth="4" />)}
                    {!icon && <path d="M30 134 L30 150 M210 134 L210 150" stroke={c.accent} strokeWidth="3" strokeLinecap="round" />}
                </g>
            );
        case 'gamer':
            return (
                <g className="ck-style ck-style-gamer">
                    {band(c.accent)}
                    {[22, mx(22) - 26].map((x) => <rect key={x} x={x} y={118} width={26} height={46} rx={11} fill={c.accent} stroke={c.outline} strokeWidth="4" />)}
                    {[35, mx(35)].map((x) => <circle key={x} cx={x} cy={141} r={6} fill={c.accessory} />)}
                    {!icon && <path d="M204 160 Q200 182 166 180" fill="none" stroke={c.accessory} strokeWidth="5" strokeLinecap="round" />}
                    {!icon && <circle cx={164} cy={180} r={6} fill={c.accessory} stroke={c.outline} strokeWidth="3" />}
                </g>
            );
        case 'scientist':
            return (
                <g className="ck-style ck-style-scientist" fill="none" stroke={c.accessory} strokeWidth="5">
                    <circle cx={86} cy={136} r={31} />
                    <circle cx={154} cy={136} r={31} />
                    <path d="M117 132 Q120 126 123 132 M55 130 L40 124 M185 130 L200 124" strokeLinecap="round" />
                </g>
            );
        case 'student':
            return (
                <g className="ck-style ck-style-student">
                    <path d="M60 56 L112 34 L164 56 L112 78 Z" fill={c.accessory} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    <path d="M84 66 L84 80 Q112 92 140 80 L140 66" fill={c.accessoryLight} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    <path d="M112 56 L66 66 L64 90" fill="none" stroke={M.yellow} strokeWidth="4" strokeLinecap="round" />
                    <circle cx={64} cy={93} r={5} fill={M.yellow} />
                </g>
            );
        case 'space':
            return (
                <g className="ck-style ck-style-space">
                    <circle cx={CX} cy={126} r={icon ? 104 : 110} fill={c.accentLight} fillOpacity="0.12" stroke={c.accessoryLight} strokeWidth="6" />
                    <path d="M44 92 Q58 52 98 34" fill="none" stroke={c.highlight} strokeWidth="7" strokeLinecap="round" opacity="0.75" />
                </g>
            );
        default:
            return null;
    }
}

/** Детали стиля на теле (под лапками). В иконке не рисуются. */
export function StyleBody({ style, c }: { style: MascotStyle; c: MascotColors }) {
    switch (style) {
        case 'emo':
            return (
                <g className="ck-style-body">
                    <path d="M58 194 Q120 222 182 194 L184 206 Q120 234 56 206 Z" fill={c.accessory} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    {[78, 99, 120, 141, 162].map((x) => <path key={x} d={`M${x - 5} ${x === 120 ? 215 : 211} L${x} ${x === 120 ? 226 : 222} L${x + 5} ${x === 120 ? 215 : 211} Z`} fill={c.accessoryLight} stroke={c.outline} strokeWidth="2" />)}
                </g>
            );
        case 'scientist':
            return (
                <g className="ck-style-body">
                    <path d="M70 196 Q96 210 112 222 L92 224 Q70 212 62 200 Z M170 196 Q144 210 128 222 L148 224 Q170 212 178 200 Z" fill={M.paper} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    <path d="M160 200 L160 186" stroke={M.anger} strokeWidth="4" strokeLinecap="round" />
                </g>
            );
        case 'developer':
            return (
                <g className="ck-style-body">
                    <rect x={150} y={176} width={32} height={20} rx={6} fill={c.accessory} stroke={c.outline} strokeWidth="3" />
                    <path d="M160 182 L156 186 L160 190 M172 182 L176 186 L172 190" fill="none" stroke={c.accent} strokeWidth="2.5" strokeLinecap="round" />
                </g>
            );
        case 'cozy':
            return (
                <g className="ck-style-body">
                    <path d="M46 176 Q120 206 194 176 L196 196 Q120 226 44 196 Z" fill={M.anger} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    <path d="M58 188 Q120 214 182 188" fill="none" stroke={M.paper} strokeWidth="4" strokeDasharray="7 7" />
                    <path d="M150 196 L160 232 L180 228 L172 192 Z" fill={M.anger} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />
                    <path d="M156 214 L176 210" stroke={M.paper} strokeWidth="3" />
                </g>
            );
        case 'space':
            return <path className="ck-style-body" d="M54 206 Q120 236 186 206 L182 222 Q120 246 58 222 Z" fill={c.accessoryLight} stroke={c.outline} strokeWidth="4" strokeLinejoin="round" />;
        default:
            return null;
    }
}

// ---------------------------------------------------------------- реквизит

/** Ноутбук — за лапками (лапки «печатают»), остальной реквизит — перед ними. */
const BACK_PROPS: ReadonlySet<MascotActivity> = new Set(['laptop']);

export function Prop({ kind, c, layer }: { kind: MascotActivity; c: MascotColors; layer: 'back' | 'front' }) {
    if (BACK_PROPS.has(kind) !== (layer === 'back')) return null;
    const o = { stroke: c.outline, strokeWidth: 4, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
    let body: ReactNode = null;
    switch (kind) {
        case 'book':
            body = (
                <>
                    <path d="M72 196 Q96 184 120 198 Q144 184 168 196 L168 226 Q144 216 120 228 Q96 216 72 226 Z" fill={c.accent} {...o} />
                    <path d="M78 199 Q98 190 118 202 L118 222 Q98 212 78 220 Z M162 199 Q142 190 122 202 L122 222 Q142 212 162 220 Z" fill={M.paper} />
                    <path d="M86 204 L108 210 M86 211 L108 216 M154 204 L132 210 M154 211 L132 216" stroke={c.shade} strokeWidth="2.5" strokeLinecap="round" />
                </>
            );
            break;
        case 'notebook':
            body = (
                <>
                    <rect x={78} y={190} width={84} height={36} rx={5} fill={M.paper} {...o} />
                    <path d="M88 200 L152 200 M88 208 L152 208 M88 216 L140 216" stroke={c.accentLight} strokeWidth="2.5" />
                    <path d="M150 176 L184 206" stroke={M.yellow} strokeWidth="8" strokeLinecap="round" />
                    <path d="M150 176 L146 172" stroke={c.outline} strokeWidth="6" strokeLinecap="round" />
                </>
            );
            break;
        case 'pencil':
            body = (
                <>
                    <rect x={70} y={196} width={74} height={30} rx={4} fill={M.paper} {...o} />
                    <path d="M80 210 Q92 202 104 212 Q116 220 128 208" fill="none" stroke={c.accentDark} strokeWidth="3" strokeLinecap="round" />
                    <g className="ck-prop-pencil">
                        <path d="M164 160 L190 202" stroke={M.yellow} strokeWidth="10" strokeLinecap="round" />
                        <path d="M186 196 L194 210 L186 206 Z" fill={c.outline} />
                    </g>
                </>
            );
            break;
        case 'laptop':
            body = (
                <>
                    <path d="M78 172 L162 172 L166 206 L74 206 Z" fill={M.screen} {...o} />
                    <path d="M86 179 L154 179 L157 199 L83 199 Z" fill={c.accent} opacity="0.35" className="ck-prop-screen" />
                    <path d="M110 185 L103 189 L110 193 M130 185 L137 189 L130 193" fill="none" stroke={c.accentLight} strokeWidth="2.5" strokeLinecap="round" />
                    <path d="M58 206 L182 206 L174 226 L66 226 Z" fill={c.accessoryLight} {...o} />
                </>
            );
            break;
        case 'compass':
            body = (
                <>
                    <path d="M64 226 Q120 186 176 226" fill="none" stroke={c.accentDark} strokeWidth="3" strokeDasharray="5 5" />
                    <g className="ck-prop-compass">
                        <path d="M196 150 L178 222 M196 150 L212 220" stroke={c.accessoryLight} strokeWidth="5" strokeLinecap="round" />
                        <circle cx={196} cy={150} r={6} fill={M.yellow} {...o} strokeWidth={3} />
                    </g>
                </>
            );
            break;
        case 'magnifier':
            body = (
                <g className="ck-prop-magnifier">
                    <path d="M176 196 L156 222" stroke={c.accessory} strokeWidth="9" strokeLinecap="round" />
                    <circle cx={190} cy={178} r={20} fill={M.tear} fillOpacity="0.35" stroke={c.accessory} strokeWidth="6" />
                    <path d="M180 170 Q186 164 194 166" fill="none" stroke={M.paper} strokeWidth="3" strokeLinecap="round" />
                </g>
            );
            break;
        case 'lightbulb':
            body = (
                <g className="ck-prop-bulb">
                    <circle cx={196} cy={78} r={16} fill={M.yellow} {...o} strokeWidth={3} />
                    <path d="M190 94 L202 94 M191 100 L201 100" stroke={c.outline} strokeWidth="3" strokeLinecap="round" />
                    <path d="M196 52 L196 46 M216 62 L221 58 M176 62 L171 58" stroke={M.yellow} strokeWidth="3.5" strokeLinecap="round" />
                </g>
            );
            break;
        case 'mug':
            body = (
                <>
                    <path d="M100 188 L140 188 L137 224 L103 224 Z" fill={M.paper} {...o} />
                    <path d="M140 196 Q154 198 152 208 Q150 216 138 216" fill="none" {...o} />
                    <path d="M101 200 L139 200" stroke={c.accent} strokeWidth="6" />
                    <path className="ck-prop-steam" d="M112 182 Q108 174 113 168 M126 182 Q122 172 128 164" fill="none" stroke={c.shade} strokeWidth="3" strokeLinecap="round" />
                </>
            );
            break;
        case 'blanket':
            body = (
                <>
                    <path d="M28 186 Q120 168 212 186 L214 230 Q120 240 26 230 Z" fill={c.accentLight} {...o} />
                    <path d="M40 198 Q120 182 200 198 M38 214 Q120 200 202 214" fill="none" stroke={c.accent} strokeWidth="4" strokeDasharray="10 8" />
                </>
            );
            break;
        case 'controller':
            body = (
                <>
                    <path d="M84 196 Q120 186 156 196 L168 220 Q170 232 156 228 L144 216 L96 216 L84 228 Q70 232 72 220 Z" fill={c.accessory} {...o} />
                    <path d="M92 206 L104 206 M98 200 L98 212" stroke={M.paper} strokeWidth="3" strokeLinecap="round" />
                    <circle cx={142} cy={202} r={3.5} fill={M.yellow} />
                    <circle cx={150} cy={209} r={3.5} fill={M.anger} />
                </>
            );
            break;
        case 'music':
            body = (
                <g className="ck-prop-notes" fill={c.accentDark}>
                    <path d="M200 78 L200 50 L216 46 L216 72" fill="none" stroke={c.accentDark} strokeWidth="4" />
                    <ellipse cx={196} cy={78} rx={6} ry={4.5} />
                    <ellipse cx={212} cy={74} rx={6} ry={4.5} />
                    <path d="M34 96 L34 74" stroke={c.accentDark} strokeWidth="4" />
                    <ellipse cx={30} cy={96} rx={6} ry={4.5} />
                </g>
            );
            break;
        case 'stars':
            body = (
                <g className="ck-prop-stars" fill={M.yellow}>
                    <path d={spark(26, 60, 9)} />
                    <path d={spark(218, 118, 7)} />
                    <path d={spark(30, 184, 6)} />
                    <circle cx={206} cy={186} r={3} />
                </g>
            );
            break;
        default:
            return null;
    }
    return <g className={`ck-prop ck-prop-${kind}`}>{body}</g>;
}

// ---------------------------------------------------------------- метки

export function Mark({ kind, c }: { kind: MarkKind; c: MascotColors }) {
    const yl = { stroke: M.yellow, strokeWidth: 6, strokeLinecap: 'round' as const };
    let body: ReactNode = null;
    switch (kind) {
        case 'sparkle':
            body = <><path d={spark(204, 56, 13)} fill={M.yellow} /><path d={spark(220, 86, 7)} fill={M.yellow} /></>;
            break;
        case 'glint':
            body = <path d={spark(206, 54, 12)} fill={M.yellow} />;
            break;
        case 'lines':
            body = <path d="M188 46 L196 28 M202 58 L220 46 M208 78 L226 76" {...yl} />;
            break;
        case 'confetti':
            body = (
                <>
                    <path d={spark(30, 50, 10)} fill={M.yellow} />
                    <path d={spark(210, 44, 12)} fill={M.yellow} />
                    <path d={heart(214, 92, 7)} fill={M.heart} />
                    <rect x={40} y={86} width={8} height={8} rx={2} fill={c.accent} />
                    <circle cx={196} cy={20} r={4} fill={M.heart} />
                    <circle cx={50} cy={22} r={4} fill={c.accent} />
                </>
            );
            break;
        case 'hearts':
            body = <><path d={heart(204, 54, 10)} fill={M.heart} /><path d={heart(222, 84, 6)} fill={M.heart} /></>;
            break;
        case 'bulb':
            body = (
                <>
                    <circle cx={204} cy={52} r={15} fill={M.yellow} stroke={c.outline} strokeWidth="3" />
                    <path d="M198 67 L210 67 M199 73 L209 73" stroke={c.outline} strokeWidth="3" strokeLinecap="round" />
                    <path d="M204 28 L204 22 M224 40 L229 36 M184 40 L179 36 M228 58 L234 58" stroke={M.yellow} strokeWidth="3.5" strokeLinecap="round" />
                </>
            );
            break;
        case 'exclaim':
            body = (
                <g fill={M.anger}>
                    <path d="M194 24 L204 24 L201 54 L197 54 Z M210 24 L220 24 L217 54 L213 54 Z" />
                    <circle cx={199} cy={62} r={4.5} />
                    <circle cx={215} cy={62} r={4.5} />
                </g>
            );
            break;
        case 'question':
            body = (
                <>
                    <path d="M194 46 Q194 28 210 28 Q226 28 224 44 Q222 54 210 58 L210 66" fill="none" stroke={c.accentDark} strokeWidth="7" strokeLinecap="round" />
                    <circle cx={210} cy={78} r={4.5} fill={c.accentDark} />
                </>
            );
            break;
        case 'thought':
            body = (
                <g fill={M.paper} stroke={c.outline} strokeWidth="3">
                    <circle cx={186} cy={86} r={5} />
                    <circle cx={200} cy={68} r={7.5} />
                    <circle cx={216} cy={46} r={10} />
                </g>
            );
            break;
        case 'swirl':
            body = <path d="M204 52 Q214 48 214 58 Q212 68 200 64 Q190 56 198 44 Q208 34 222 42" fill="none" stroke={c.accentDark} strokeWidth="4" strokeLinecap="round" />;
            break;
        case 'tears':
            body = (
                <g fill={M.tear} opacity="0.9">
                    {[78, mx(78)].map((x) => <path key={x} d={`M${x - 6} 146 Q${x - 10} 176 ${x - 14} 196 L${x + 2} 196 Q${x + 2} 172 ${x + 6} 146 Z`} />)}
                </g>
            );
            break;
        case 'anger':
            body = <path d="M196 48 Q204 56 196 64 M214 48 Q206 56 214 64 M198 46 Q205 54 212 46 M198 66 Q205 58 212 66" fill="none" stroke={M.anger} strokeWidth="4" strokeLinecap="round" />;
            break;
        case 'steam':
            body = (
                <g fill={c.shade} stroke={c.outline} strokeWidth="3">
                    <circle cx={206} cy={110} r={9} />
                    <circle cx={218} cy={100} r={7} />
                    <circle cx={226} cy={114} r={6} />
                </g>
            );
            break;
        case 'sweat':
            body = <path d="M196 70 Q186 86 192 92 Q200 98 204 88 Q206 80 196 70 Z" fill={M.tear} stroke={c.outline} strokeWidth="2.5" />;
            break;
        case 'gloom':
            body = <path d="M96 76 L96 104 M108 72 L108 110 M120 72 L120 102 M132 72 L132 112 M144 76 L144 100" stroke={M.gloom} strokeWidth="4" strokeLinecap="round" opacity="0.75" />;
            break;
        case 'orbit':
            body = (
                <g fill={M.yellow}>
                    <path d={spark(58, 92, 8)} />
                    <path d={spark(120, 76, 7)} />
                    <path d={spark(184, 92, 8)} />
                </g>
            );
            break;
        case 'z':
            body = <path d="M194 78 L206 78 L194 90 L206 90" fill="none" stroke={c.accentDark} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />;
            break;
        case 'zzz':
            body = (
                <g fill="none" stroke={c.accentDark} strokeLinecap="round" strokeLinejoin="round">
                    <path className="ck-z ck-z1" d="M184 86 L194 86 L184 96 L194 96" strokeWidth="4" />
                    <path className="ck-z ck-z2" d="M198 62 L212 62 L198 76 L212 76" strokeWidth="5" />
                    <path className="ck-z ck-z3" d="M214 30 L232 30 L214 48 L232 48" strokeWidth="6" />
                </g>
            );
            break;
        case 'sigh':
            body = <path d="M146 180 Q156 172 166 178 Q176 172 182 182 Q178 190 166 188 Q156 192 146 180 Z" fill={c.shade} stroke={c.outline} strokeWidth="2.5" />;
            break;
        case 'ellipsis':
            body = <g fill={c.line}><circle cx={190} cy={64} r={4.5} /><circle cx={204} cy={64} r={4.5} /><circle cx={218} cy={64} r={4.5} /></g>;
            break;
        default:
            return null;
    }
    return <g className={`ck-mark ck-mark-${kind}`}>{body}</g>;
}
