// scripts/export-brand.tsx
//
// Бренд Чубзика V2: статичные SVG из ТОГО ЖЕ рендерера, что в приложении.
//
//   public/favicon.svg                — статичный favicon (классическая голова);
//   public/icons/app-icon.svg         — исходник PNG-иконок (render-icons.cjs);
//   public/icons/app-icon-maskable.svg
//   docs/brand/v2/mascot/…            — выражения, палитры, стили;
//   docs/brand/v2/icons/…             — упрощённая голова во всех палитрах и моно;
//   docs/brand/v2/logo/…              — словесный знак и горизонтальный логотип.
//
// Архив V1 — docs/brand/legacy/v1/ и scripts/legacy/. Запуск (без новых
// зависимостей — vite-node идёт с vitest):
//
//   cd mathlingo-frontend && npx vite-node scripts/export-brand.tsx
//
// PNG (32, 180, 192, 512) — scripts/render-icons.cjs, см. BRAND_IDENTITY.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import Chubzik from '../src/components/mascot/Chubzik';
import {
    MASCOT_EXPRESSIONS, MASCOT_PALETTES, MASCOT_STYLES, PALETTE_COLORS, type MascotPalette,
} from '../src/components/mascot/catalog';
import { initI18n } from '../src/i18n/config';

const ROOT = resolve(process.cwd());
const write = (path: string, svg: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`);
};
const docs = (rel: string, svg: string) => write(resolve(ROOT, '../docs/brand/v2', rel), svg);
const pub = (rel: string, svg: string) => write(resolve(ROOT, 'public', rel), svg);

const NAVY = '#12304F';
const TEAL = '#0E9488';
const TEAL_BRIGHT = '#3DD5C7';
const DARK_BG = '#0F2A30';
const FONT = "Nunito, 'Arial Rounded MT Bold', 'Helvetica Neue', Arial, sans-serif";

/** Отдельный SVG-документ из разметки рендерера (без служебных атрибутов). */
function standalone(el: React.ReactElement, size?: number): string {
    let svg = renderToStaticMarkup(el)
        .replace(/ (class|data-[a-z-]+|focusable|role|aria-[a-z]+)="[^"]*"/g, '')
        .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    if (size) svg = svg.replace(/ width="[^"]*" height="[^"]*"/, ` width="${size}" height="${size}"`);
    return svg;
}

/** Иконка-голова, вложенная в другой SVG по координатам. */
function nestedIcon(palette: MascotPalette, x: number, y: number, size: number): string {
    return standalone(<Chubzik form="icon" palette={palette} still decorative />)
        .replace('<svg xmlns="http://www.w3.org/2000/svg" ', '<svg ')
        .replace(/ width="[^"]*" height="[^"]*"/, ` x="${x}" y="${y}" width="${size}" height="${size}"`);
}

/** Словесный знак: «Math» тёмно-синий, «Lingo» бирюзовый, дуга под «Lingo». */
function wordmark(x: number, baseline: number, fontSize: number, math: string, lingo: string): string {
    const mathW = fontSize * 2.37; // ширина «Math» в Nunito 800 (≈)
    const lingoW = fontSize * 2.42;
    const ux = x + mathW;
    const uy = baseline + fontSize * 0.2;
    return `<g font-family="${FONT}" font-weight="800" font-size="${fontSize}" letter-spacing="-1">`
        + `<text x="${x}" y="${baseline}" fill="${math}">Math<tspan fill="${lingo}">Lingo</tspan></text></g>`
        + `<path d="M${ux + 3} ${uy + 6} C${ux + lingoW * 0.3} ${uy - 2} ${ux + lingoW * 0.7} ${uy - 3} ${ux + lingoW - 3} ${uy + 3}" `
        + `fill="none" stroke="${lingo}" stroke-width="${(fontSize * 0.075).toFixed(1)}" stroke-linecap="round"/>`;
}

const doc = (viewBox: string, body: string, title = 'MathLingo') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>`;

await initI18n('ru');

// --- Приложение ------------------------------------------------------------
pub('favicon.svg', standalone(<Chubzik form="icon" palette="classic" still decorative />, 64));
const appIcon = (inset: number, rounded: boolean) => doc('0 0 512 512',
    `<rect width="512" height="512"${rounded ? ' rx="112"' : ''} fill="${PALETTE_COLORS.classic.accent}"/>`
    + `<circle cx="256" cy="262" r="${(512 - inset * 2) / 2 - 6}" fill="#FFFFFF" opacity="0.18"/>`
    + nestedIcon('classic', inset, inset, 512 - inset * 2));
pub('icons/app-icon.svg', appIcon(56, true));
// Maskable: знак внутри безопасной зоны (круг 80 % стороны).
pub('icons/app-icon-maskable.svg', appIcon(112, false));

// --- Маскот ----------------------------------------------------------------
for (const emotion of MASCOT_EXPRESSIONS) {
    docs(`mascot/expressions/chubzik-${emotion}.svg`, standalone(<Chubzik emotion={emotion} still decorative />, 480));
}
for (const palette of MASCOT_PALETTES) {
    docs(`mascot/palettes/chubzik-${palette}.svg`, standalone(<Chubzik palette={palette} still decorative />, 480));
    docs(`icons/icon-${palette}.svg`, standalone(<Chubzik form="icon" palette={palette} still decorative />, 256));
}
for (const style of MASCOT_STYLES) {
    docs(`mascot/styles/chubzik-${style}.svg`, standalone(<Chubzik style={style} still decorative />, 480));
}

// --- Логотип ---------------------------------------------------------------
docs('logo/wordmark.svg', doc('0 0 520 150', wordmark(12, 100, 96, NAVY, TEAL)));
docs('logo/wordmark-dark.svg', doc('0 0 520 150', `<rect width="520" height="150" rx="24" fill="${DARK_BG}"/>${wordmark(12, 100, 96, '#EAF3F7', TEAL_BRIGHT)}`));
docs('logo/horizontal.svg', doc('0 0 700 170', nestedIcon('classic', 6, 10, 150) + wordmark(176, 112, 96, NAVY, TEAL)));
docs('logo/horizontal-dark.svg', doc('0 0 700 170', `<rect width="700" height="170" rx="28" fill="${DARK_BG}"/>${nestedIcon('classic', 6, 10, 150)}${wordmark(176, 112, 96, '#EAF3F7', TEAL_BRIGHT)}`));
docs('logo/horizontal-mono.svg', doc('0 0 700 170', nestedIcon('monochrome', 6, 10, 150) + wordmark(176, 112, 96, '#1F2328', '#1F2328')));

console.log('V2: public/favicon.svg, public/icons/*.svg, docs/brand/v2/* обновлены');
