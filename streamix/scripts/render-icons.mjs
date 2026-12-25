// Rend les PNG de l'icône et l'image de partage à partir des SVG de marque.
// Usage : node scripts/render-icons.mjs   (nécessite Playwright + Chromium)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

const jobs = [
  ['icons/icon.svg', 'icons/icon-512.png', 512],
  ['icons/icon.svg', 'icons/icon-192.png', 192],
  ['icons/icon-maskable.svg', 'icons/icon-maskable-512.png', 512],
  ['icons/icon-maskable.svg', 'icons/apple-touch-icon.png', 180],
  ['icons/favicon.svg', 'icons/favicon-32.png', 32],
];

const og = () => `<!DOCTYPE html><html><body style="margin:0;width:1200px;height:630px;overflow:hidden;
background:radial-gradient(ellipse 80% 90% at 30% 20%,#1a1f4a 0%,#0a0c1e 55%,#04050b 100%);display:grid;place-items:center;font-family:sans-serif">
<div style="position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(140,160,255,.05) 0 1px,transparent 1px 48px),repeating-linear-gradient(90deg,rgba(140,160,255,.05) 0 1px,transparent 1px 48px)"></div>
<div style="position:relative;text-align:center">
<div style="width:820px">${read('assets/logo.svg').replace('<svg ', '<svg width="820" ')}</div>
<div style="color:#b9c2ff;font-size:30px;letter-spacing:.5px;margin-top:28px">Films, séries et animation en streaming HD</div></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [src, out, size] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  const svg = read(src).replace(/ width="\d+" height="\d+"/, ` width="${size}" height="${size}"`);
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: path.join(root, out), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  console.log('✓', out);
}
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(og());
await page.screenshot({ path: path.join(root, 'assets/og-image.png') });
console.log('✓ assets/og-image.png');
await browser.close();
