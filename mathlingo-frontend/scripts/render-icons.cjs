// scripts/render-icons.cjs
//
// PNG-иконки из SVG V2 (scripts/export-brand.tsx) через установленный
// Chrome/Chromium. Пакет puppeteer-core НЕ добавлен в зависимости проекта —
// поставьте его временно вне проекта и передайте через NODE_PATH:
//
//   npm i --prefix /tmp/icon-tools puppeteer-core
//   NODE_PATH=/tmp/icon-tools/node_modules \
//   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//   node scripts/render-icons.cjs
//
// Пишет: public/favicon-32.png, public/apple-touch-icon.png (180),
// public/icons/icon-192.png, icon-512.png, icon-maskable-512.png.
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const pub = path.resolve(__dirname, '../public');
const JOBS = [
    ['favicon.svg', 'favicon-32.png', 32],
    ['icons/app-icon.svg', 'apple-touch-icon.png', 180],
    ['icons/app-icon.svg', 'icons/icon-192.png', 192],
    ['icons/app-icon.svg', 'icons/icon-512.png', 512],
    ['icons/app-icon-maskable.svg', 'icons/icon-maskable-512.png', 512],
];

(async () => {
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    for (const [src, out, size] of JOBS) {
        const svg = fs.readFileSync(path.join(pub, src), 'utf8');
        const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
        await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
        await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${url}" width="${size}" height="${size}" style="display:block"></body></html>`);
        await page.waitForFunction(() => document.images[0].complete);
        await page.screenshot({ path: path.join(pub, out), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
        console.log(out, size);
    }
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
