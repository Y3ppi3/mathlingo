// scripts/legacy/export-brand-v1.tsx
//
// АРХИВ (Чубзик V1). Генератор концепций логотипа фазы 1; сохранён, чтобы
// концепции A/B/C можно было пересобрать. Пишет в docs/brand/legacy/v1/.
// Листы маскота V1 здесь больше не рендерятся — рендерер V1 заменён V2;
// готовые SVG V1 лежат в docs/brand/legacy/v1/mascot/. Актуальный бренд —
// scripts/export-brand.tsx.
//
//   cd mathlingo-frontend && npx vite-node scripts/legacy/export-brand-v1.tsx
//
// Исходное описание:
// Генерирует статичные SVG бренда в docs/brand/ (BRAND_IDENTITY.md):
//   mascot/   — Чубзик во всех состояниях, палитрах и emo-варианте
//               (рендер ТОГО ЖЕ компонента, что в приложении);
//   logos/    — три концепции логотипа (A, B, C) во всех вариантах;
//   icons/    — фавикон и иконки приложения для рекомендованной концепции.
// Ничего не кладёт в public/ и не меняет логотип приложения: выбор за
// владельцем. Запуск (без новых зависимостей — vite-node идёт с vitest):
//
//   cd mathlingo-frontend && npx vite-node scripts/export-brand.tsx
//
// PNG (apple-touch-icon 180, PWA 192/512) делаются при внедрении выбранной
// концепции — см. BRAND_IDENTITY.md, «Как внедрить».
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CHUBZIK_PALETTES, type ChubzikPalette } from './v1-palettes';

const OUT = resolve(process.cwd(), '../docs/brand/legacy/v1');
const write = (rel: string, svg: string) => {
    const file = resolve(OUT, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, svg.startsWith('<?xml') ? svg : `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`);
};

const C = CHUBZIK_PALETTES.teal;
const BRAND = {
    ink: C.ink, teal: '#1FB5A1', tealBright: C.accent, cream: C.face, yellow: '#FFC93C',
    darkBg: '#0F2A30', white: '#FFFFFF',
};
// Шрифт надписи: Nunito (как в интерфейсе) с округлыми системными запасными.
// Текст живой — перед печатью/вывеской перевести в кривые (BRAND_IDENTITY.md).
const FONT = "Nunito, 'Arial Rounded MT Bold', 'Helvetica Neue', Arial, sans-serif";

// ---------------------------------------------------------------- Голова
// Упрощённая голова Чубзика (знак логотипа): та же геометрия ушей,
// хохолка и мордочки, что в компоненте, без тела и лап.
type HeadOpts = {
    eyes: 'happy' | 'open' | 'dots';
    whiskers?: boolean;
    mono?: string; // один цвет — линейная версия
    palette?: ChubzikPalette;
    line?: number;
};
function head({ eyes, whiskers = true, mono, palette = 'teal', line = 6 }: HeadOpts): string {
    const c = CHUBZIK_PALETTES[palette];
    const ink = mono ?? c.ink;
    const fill = (color: string) => (mono ? 'none' : color);
    const sw = `stroke="${ink}" stroke-width="${line}" stroke-linejoin="round" stroke-linecap="round"`;
    const parts: string[] = [];
    const TUFT = 'M70 56 C60 38 68 18 90 12 C86 22 88 30 96 34 C94 16 110 2 136 4 C126 12 122 22 126 32 C140 26 156 32 162 46 C144 44 130 50 118 60 C102 52 84 52 70 56 Z';
    // Линейная версия без заливок: маски убирают линии, которые в цветной
    // версии закрыты заливкой (основания ушей внутри мордочки, контур под хохолком).
    if (mono) {
        parts.push(`<defs><mask id="ml-ears" maskUnits="userSpaceOnUse" x="-20" y="-20" width="240" height="230"><rect x="-20" y="-20" width="240" height="230" fill="#fff"/><ellipse cx="100" cy="112" rx="80" ry="70" fill="#000"/><path d="${TUFT}" fill="#000"/></mask><mask id="ml-face" maskUnits="userSpaceOnUse" x="-20" y="-20" width="240" height="230"><rect x="-20" y="-20" width="240" height="230" fill="#fff"/><path d="${TUFT}" fill="#000"/></mask></defs>`);
    }
    const ears = `<path d="M32 98 Q20 48 36 26 Q66 34 92 50 Z" fill="${fill(c.accent)}" ${sw}/><path d="M168 98 Q180 48 164 26 Q134 34 108 50 Z" fill="${fill(c.accent)}" ${sw}/>`;
    parts.push(mono ? `<g mask="url(#ml-ears)">${ears}</g>` : ears);
    if (!mono) {
        parts.push(`<path d="M44 80 Q38 54 46 40 Q62 46 76 54 Z" fill="${c.accentLight}"/>`);
        parts.push(`<path d="M156 80 Q162 54 154 40 Q138 46 124 54 Z" fill="${c.accentLight}"/>`);
    }
    const face = `<ellipse cx="100" cy="112" rx="80" ry="70" fill="${fill(c.face)}" ${sw}/>`;
    parts.push(mono ? `<g mask="url(#ml-face)">${face}</g>` : face);
    parts.push(`<path d="${TUFT}" fill="${fill(c.accent)}" ${sw}/>`);
    if (!mono) parts.push(`<path d="M84 46 C88 34 102 22 120 16" fill="none" stroke="${c.accentLight}" stroke-width="4.5" stroke-linecap="round"/>`);
    const L = (d: string, w = line) => `<path d="${d}" fill="none" stroke="${mono ?? c.line}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (eyes === 'happy') {
        parts.push(L('M47 114 Q64 94 81 114'), L('M119 114 Q136 94 153 114'));
    } else if (eyes === 'dots') {
        parts.push(`<circle cx="66" cy="110" r="15" fill="${ink}"/><circle cx="134" cy="110" r="15" fill="${ink}"/>`);
        if (!mono) parts.push(`<circle cx="71" cy="104" r="5" fill="#fff"/><circle cx="139" cy="104" r="5" fill="#fff"/>`);
    } else {
        for (const x of [64, 136]) {
            parts.push(`<circle cx="${x}" cy="108" r="24" fill="${fill(c.iris)}" stroke="${ink}" stroke-width="5"/>`);
            parts.push(`<circle cx="${x}" cy="107" r="15" fill="${ink}"/>`);
            if (!mono) parts.push(`<circle cx="${x + 7}" cy="99" r="6.5" fill="#fff"/><circle cx="${x - 6}" cy="114" r="3" fill="#fff"/>`);
        }
    }
    if (!mono) parts.push(`<ellipse cx="44" cy="140" rx="11" ry="7" fill="${c.blush}"/><ellipse cx="156" cy="140" rx="11" ry="7" fill="${c.blush}"/>`);
    parts.push(`<path d="M95 124 Q100 120 105 124 Q100 130 95 124 Z" fill="${mono ?? c.line}"/>`);
    parts.push(L('M88 134 Q94 142 100 134 Q106 142 112 134', 4.5));
    if (whiskers) {
        parts.push(L('M24 110 L-6 104 M24 124 L-8 128', 4.5), L('M176 110 L206 104 M176 124 L208 128', 4.5));
    }
    return parts.join('');
}
const HEAD_VIEWBOX = '-10 0 220 190';

// ---------------------------------------------------------------- Надпись
function wordmarkGroup(x: number, y: number, size: number, math: string, lingo: string, swoosh: string | null, weight = 900) {
    // Ширина фиксирована (textLength), чтобы раскладка не зависела от того,
    // установлен ли Nunito у зрителя.
    const w = size * 4.4;
    const s = swoosh
        ? `<path d="M${x + w * 0.45} ${y + size * 0.32} Q${x + w * 0.72} ${y + size * 0.18} ${x + w * 1.0} ${y + size * 0.26}" fill="none" stroke="${swoosh}" stroke-width="${size * 0.09}" stroke-linecap="round"/>`
        : '';
    return `<text x="${x}" y="${y}" font-family="${FONT}" font-weight="${weight}" font-size="${size}" textLength="${w}" lengthAdjust="spacingAndGlyphs"><tspan fill="${math}">Math</tspan><tspan fill="${lingo}">Lingo</tspan></text>${s}`;
}

const svg = (viewBox: string, body: string, title: string, extra = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${title}"${extra}><title>${title}</title>${body}</svg>`;

// ---------------------------------------------------------------- Концепция A
// «Чубзик + надпись»: дружелюбная голова маскота, надпись с волной-подчёркиванием.
function conceptA() {
    const dir = 'logos/concept-a-mascot';
    const mark = (o: HeadOpts) => svg(HEAD_VIEWBOX, head(o), 'MathLingo');
    write(`${dir}/mark.svg`, mark({ eyes: 'happy' }));
    write(`${dir}/mark-open-eyes.svg`, mark({ eyes: 'open' }));
    write(`${dir}/mono.svg`, mark({ eyes: 'happy', mono: BRAND.ink }));
    write(`${dir}/mono-white.svg`, mark({ eyes: 'happy', mono: BRAND.white }));
    write(`${dir}/icon-small.svg`, svg('-6 0 212 190', head({ eyes: 'dots', whiskers: false, line: 9 }), 'MathLingo'));
    const horiz = (math: string, lingo: string, bg?: string) => svg('-14 0 780 190',
        `${bg ? `<rect x="-14" y="0" width="780" height="190" rx="28" fill="${bg}"/>` : ''}${head({ eyes: 'happy' })}<g>${wordmarkGroup(226, 122, 96, math, lingo, lingo)}</g>`, 'MathLingo');
    write(`${dir}/horizontal.svg`, horiz(BRAND.ink, BRAND.teal));
    write(`${dir}/horizontal-light.svg`, horiz(BRAND.ink, BRAND.teal, BRAND.cream));
    write(`${dir}/horizontal-dark.svg`, horiz(BRAND.white, BRAND.tealBright, BRAND.darkBg));
    write(`${dir}/horizontal-mono.svg`, svg('-14 0 780 190', `${head({ eyes: 'happy', mono: BRAND.ink })}${wordmarkGroup(226, 122, 96, BRAND.ink, BRAND.ink, BRAND.ink)}`, 'MathLingo'));
    write(`${dir}/wordmark.svg`, svg('0 0 470 150', wordmarkGroup(8, 100, 96, BRAND.ink, BRAND.teal, BRAND.teal), 'MathLingo'));
    write(`${dir}/wordmark-dark.svg`, svg('0 0 470 150', `<rect width="470" height="150" rx="24" fill="${BRAND.darkBg}"/>${wordmarkGroup(8, 100, 96, BRAND.white, BRAND.tealBright, BRAND.tealBright)}`, 'MathLingo'));
}

// ---------------------------------------------------------------- Концепция B
// «M с ушками»: геометрическая монограмма — буква M, вершины которой
// становятся кошачьими ушками, и искра «озарения».
function monogram(fg: string, bg: string | null, sparkle: string | null, size = 200) {
    const r = size * 0.22;
    return `${bg ? `<rect width="${size}" height="${size}" rx="${r}" fill="${bg}"/>` : ''}
<g transform="scale(${size / 200})">
<path d="M46 74 L40 30 L80 52 Z M154 74 L160 30 L120 52 Z" fill="${fg}" stroke="${fg}" stroke-width="10" stroke-linejoin="round"/>
<path d="M54 156 V66 L100 118 L146 66 V156" fill="none" stroke="${fg}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
${sparkle ? `<path d="M168 22 Q171 40 186 44 Q171 48 168 66 Q165 48 150 44 Q165 40 168 22Z" fill="${sparkle}"/>` : ''}
</g>`;
}
function conceptB() {
    const dir = 'logos/concept-b-monogram';
    write(`${dir}/mark.svg`, svg('0 0 200 200', monogram(BRAND.white, BRAND.teal, BRAND.yellow), 'MathLingo'));
    write(`${dir}/mark-light.svg`, svg('0 0 200 200', monogram(BRAND.teal, BRAND.cream, BRAND.yellow), 'MathLingo'));
    write(`${dir}/mark-dark.svg`, svg('0 0 200 200', monogram(BRAND.tealBright, BRAND.darkBg, BRAND.yellow), 'MathLingo'));
    write(`${dir}/mono.svg`, svg('0 0 200 200', monogram(BRAND.ink, null, BRAND.ink), 'MathLingo'));
    write(`${dir}/mono-white.svg`, svg('0 0 200 200', monogram(BRAND.white, null, BRAND.white), 'MathLingo'));
    write(`${dir}/icon-small.svg`, svg('0 0 200 200', monogram(BRAND.white, BRAND.teal, null), 'MathLingo'));
    const horiz = (math: string, lingo: string, bg?: string) => svg('0 0 760 200',
        `${bg ? `<rect width="760" height="200" rx="28" fill="${bg}"/>` : ''}${monogram(BRAND.white, BRAND.teal, BRAND.yellow)}${wordmarkGroup(230, 128, 96, math, lingo, null, 800)}`, 'MathLingo');
    write(`${dir}/horizontal.svg`, horiz(BRAND.ink, BRAND.teal));
    write(`${dir}/horizontal-light.svg`, horiz(BRAND.ink, BRAND.teal, BRAND.cream));
    write(`${dir}/horizontal-dark.svg`, horiz(BRAND.white, BRAND.tealBright, BRAND.darkBg));
    write(`${dir}/horizontal-mono.svg`, svg('0 0 760 200', `${monogram(BRAND.ink, null, BRAND.ink)}${wordmarkGroup(230, 128, 96, BRAND.ink, BRAND.ink, null, 800)}`, 'MathLingo'));
    write(`${dir}/wordmark.svg`, svg('0 0 470 150', wordmarkGroup(8, 100, 96, BRAND.ink, BRAND.teal, null, 800), 'MathLingo'));
    write(`${dir}/wordmark-dark.svg`, svg('0 0 470 150', `<rect width="470" height="150" rx="24" fill="${BRAND.darkBg}"/>${wordmarkGroup(8, 100, 96, BRAND.white, BRAND.tealBright, null, 800)}`, 'MathLingo'));
}

// ---------------------------------------------------------------- Концепция C
// «Линия»: минималистичная голова одной линией и лёгкая надпись.
function conceptC() {
    const dir = 'logos/concept-c-line';
    const line = (color: string, w = 7, eyes: HeadOpts['eyes'] = 'happy', wh = true) =>
        head({ eyes, mono: color, line: w, whiskers: wh });
    write(`${dir}/mark.svg`, svg(HEAD_VIEWBOX, line(BRAND.teal), 'MathLingo'));
    write(`${dir}/mark-light.svg`, svg(HEAD_VIEWBOX, `<rect x="-10" width="220" height="190" rx="36" fill="${BRAND.cream}"/>${line(BRAND.ink)}`, 'MathLingo'));
    write(`${dir}/mark-dark.svg`, svg(HEAD_VIEWBOX, `<rect x="-10" width="220" height="190" rx="36" fill="${BRAND.darkBg}"/>${line(BRAND.tealBright)}`, 'MathLingo'));
    write(`${dir}/mono.svg`, svg(HEAD_VIEWBOX, line(BRAND.ink), 'MathLingo'));
    write(`${dir}/mono-white.svg`, svg(HEAD_VIEWBOX, line(BRAND.white), 'MathLingo'));
    write(`${dir}/icon-small.svg`, svg('-6 0 212 190', line(BRAND.teal, 11, 'dots', false), 'MathLingo'));
    const horiz = (mark: string, text: string, bg?: string) => svg('-14 0 780 190',
        `${bg ? `<rect x="-14" width="780" height="190" rx="28" fill="${bg}"/>` : ''}${line(mark)}${wordmarkGroup(226, 122, 92, text, mark, null, 600)}`, 'MathLingo');
    write(`${dir}/horizontal.svg`, horiz(BRAND.teal, BRAND.ink));
    write(`${dir}/horizontal-light.svg`, horiz(BRAND.teal, BRAND.ink, BRAND.cream));
    write(`${dir}/horizontal-dark.svg`, horiz(BRAND.tealBright, BRAND.white, BRAND.darkBg));
    write(`${dir}/horizontal-mono.svg`, horiz(BRAND.ink, BRAND.ink));
    write(`${dir}/wordmark.svg`, svg('0 0 470 150', wordmarkGroup(8, 100, 92, BRAND.ink, BRAND.teal, null, 600), 'MathLingo'));
    write(`${dir}/wordmark-dark.svg`, svg('0 0 470 150', `<rect width="470" height="150" rx="24" fill="${BRAND.darkBg}"/>${wordmarkGroup(8, 100, 92, BRAND.white, BRAND.tealBright, null, 600)}`, 'MathLingo'));
}

// ---------------------------------------------------------------- Иконки (рекомендация: A)
function icons() {
    const dir = 'icons';
    // Фавикон: голова с глазами-точками читается и в 16 px.
    write(`${dir}/favicon.svg`, svg('-10 -10 220 210', head({ eyes: 'dots', whiskers: false, line: 9 }), 'MathLingo'));
    // Иконка приложения: бирюзовый квадрат, кремовая голова (как в референсах).
    const app = (bg: string, scale: number) => {
        const s = 512;
        const w = 220 * scale;
        const x = (s - w) / 2;
        const y = (s - 190 * scale) / 2 + 8 * scale;
        return svg(`0 0 ${s} ${s}`, `<rect width="${s}" height="${s}" ${bg === 'full' ? '' : 'rx="112"'} fill="${BRAND.teal}"/><g transform="translate(${x + 10 * scale} ${y}) scale(${scale})">${head({ eyes: 'open', whiskers: true })}</g>`, 'MathLingo');
    };
    write(`${dir}/app-icon.svg`, app('rounded', 1.75));
    // Maskable: без скругления, знак внутри безопасной зоны 80 %.
    write(`${dir}/app-icon-maskable.svg`, app('full', 1.5));
    write(`${dir}/app-icon-light.svg`, svg('0 0 512 512', `<rect width="512" height="512" rx="112" fill="${BRAND.cream}"/><g transform="translate(73.5 82) scale(1.75)">${head({ eyes: 'open' })}</g>`, 'MathLingo'));
    write(`${dir}/app-icon-dark.svg`, svg('0 0 512 512', `<rect width="512" height="512" rx="112" fill="${BRAND.darkBg}"/><g transform="translate(73.5 82) scale(1.75)">${head({ eyes: 'happy' })}</g>`, 'MathLingo'));
}

conceptA();
conceptB();
conceptC();
icons();
console.log('docs/brand/legacy/v1: SVG концепций V1 обновлены');
