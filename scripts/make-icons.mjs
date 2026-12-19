#!/usr/bin/env node
// Renders the app's PNG icons from public/icons/icon.svg with Playwright's Chromium.
//
//   node scripts/make-icons.mjs                 # writes public/icons/*.png
//   node scripts/make-icons.mjs --preview a.png # also renders a contact sheet (sizes down to 29 px)
//
// icon.svg is the single source: a background <rect id="bg"> and a <g id="glyph">. The square
// variants (maskable, Apple touch icon) reuse the glyph on a full-bleed background; the maskable
// one shrinks it into the 80 % safe zone so launchers can crop it to any shape.
// Playwright is loaded from PLAYWRIGHT_MODULE_DIR, /opt/node-tools/node_modules or node_modules.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'public', 'icons');
const source = readFileSync(path.join(iconsDir, 'icon.svg'), 'utf8');

const glyphMatch = /<g id="glyph"[^>]*>[\s\S]*?<\/g>/.exec(source);
const bgMatch = /<rect id="bg"[^>]*fill="(#[0-9a-fA-F]{3,8})"/.exec(source);
if (!glyphMatch || !bgMatch) throw new Error('icon.svg needs <rect id="bg" fill="…"> and <g id="glyph">');
const GLYPH = glyphMatch[0];
const BG = bgMatch[1];

const sized = (svg, size) => svg.replace(/<svg\b[^>]*>/, (tag) => tag.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '').replace('<svg', `<svg width="${size}" height="${size}"`));

/** Rounded-square icon ("any" purpose): icon.svg itself. */
const roundedIcon = () => source;

/** Full-bleed square with the glyph scaled about the centre (maskable / Apple touch icon). */
const squareIcon = (scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${BG}"/>` +
  `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${GLYPH}</g></svg>`;

/** Home Screen shortcut icons (96 px): the action's glyph on the app background. */
const shortcutIcon = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="${BG}"/>${inner}</svg>`;

const VIDEO_GLYPH = '<path d="M36 28 L36 68 L68 48 Z" fill="#ff4f3f" stroke="#ff4f3f" stroke-width="10" stroke-linejoin="round"/>';
const GAME_GLYPH =
  '<rect x="16" y="32" width="64" height="36" rx="18" fill="#ff4f3f"/>' +
  `<path d="M33 41 V59 M24 50 H42" stroke="${BG}" stroke-width="6" stroke-linecap="round"/>` +
  `<circle cx="61" cy="45" r="4.5" fill="${BG}"/><circle cx="70" cy="54" r="4.5" fill="${BG}"/>`;

const OUTPUTS = [
  { file: 'icon-192.png', size: 192, svg: roundedIcon() },
  { file: 'icon-512.png', size: 512, svg: roundedIcon() },
  { file: 'maskable-512.png', size: 512, svg: squareIcon(0.78) },
  { file: 'apple-touch-icon.png', size: 180, svg: squareIcon(0.9) },
  { file: 'favicon-32.png', size: 32, svg: roundedIcon() },
  { file: 'shortcut-video-96.png', size: 96, svg: shortcutIcon(VIDEO_GLYPH) },
  { file: 'shortcut-game-96.png', size: 96, svg: shortcutIcon(GAME_GLYPH) },
];

function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_MODULE_DIR, '/opt/node-tools/node_modules/', path.join(root, 'node_modules') + path.sep].filter(Boolean);
  for (const dir of dirs) {
    try {
      return createRequire(dir.endsWith(path.sep) ? dir : dir + path.sep)('playwright');
    } catch {
      // try the next location
    }
  }
  throw new Error('Playwright is not installed. Set PLAYWRIGHT_MODULE_DIR to a node_modules folder that contains it.');
}

function pngSize(buffer) {
  const signature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== signature) throw new Error('not a PNG');
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

async function render(page, svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized(svg, size)}</body></html>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

async function contactSheet(page, file) {
  const img = (svg, size, extra = '') => `<img width="${size}" height="${size}" style="${extra}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`;
  const row = (bg, color) =>
    `<div style="display:flex;gap:16px;align-items:end;padding:16px;background:${bg};color:${color}">` +
    [180, 96, 64, 48, 32, 29].map((s) => `<figure style="margin:0;text-align:center">${img(roundedIcon(), s)}<figcaption>${s}</figcaption></figure>`).join('') +
    `</div>`;
  const masks =
    `<div style="display:flex;gap:16px;padding:16px;background:#2a2d36">` +
    `<div style="position:relative">${img(squareIcon(0.78), 160)}<div style="position:absolute;inset:16px;border:1px dashed #0f0;border-radius:50%"></div></div>` +
    img(squareIcon(0.78), 160, 'border-radius:50%') +
    img(squareIcon(0.78), 160, 'border-radius:36px') +
    img(squareIcon(0.9), 160, 'border-radius:36px') +
    img(shortcutIcon(VIDEO_GLYPH), 96) +
    img(shortcutIcon(GAME_GLYPH), 96) +
    `</div>`;
  await page.setViewportSize({ width: 760, height: 620 });
  await page.setContent(`<!doctype html><body style="margin:0;font:12px system-ui">${row('#ffffff', '#000')}${row('#0b0c10', '#fff')}${row('#4b6cb7', '#fff')}${masks}</body>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  writeFileSync(file, await page.screenshot({ fullPage: true }));
  console.log(`preview → ${file}`);
}

async function main() {
  const previewIndex = process.argv.indexOf('--preview');
  const previewFile = previewIndex > 0 ? process.argv[previewIndex + 1] : null;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const { file, size, svg } of OUTPUTS) {
      const png = await render(page, svg, size);
      const [w, h] = pngSize(png);
      if (w !== size || h !== size) throw new Error(`${file}: rendered ${w}x${h}, expected ${size}x${size}`);
      writeFileSync(path.join(iconsDir, file), png);
      console.log(`${file.padEnd(24)} ${size}x${size}  ${png.length} bytes`);
    }
    if (previewFile) await contactSheet(page, path.resolve(previewFile));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
