#!/usr/bin/env node
/**
 * CodeVid Studio — end-to-end run of the whole app in a real browser (`npm run test:e2e`).
 *
 *   node tests/e2e/run.mjs [--skip-build] [--port 5190] [--out <dir>] [--shots <dir>]
 *
 * Playwright Chromium (from /opt/node-tools, or PLAYWRIGHT_MODULE_DIR) drives the production build
 * at an iPhone-13-like size (390×844, touch, mobile). api.anthropic.com is mocked with context.route
 * (tests/e2e/lib/mock-anthropic.mjs): a realistic Models API list and real SSE streams for the router,
 * a builder agent that writes index.html + main.js with tool calls and runs the preview, the QA vision
 * review and the librarian. Everything else is the real app: storage (IndexedDB), the orchestrator,
 * the preview runtime in its sandboxed iframe, the shortcut library, exports and the service worker.
 *
 * Scenarios: onboarding with an API key (models listed from the mock) → create a project from the
 * Projects screen → the run progresses in the activity feed → files in the Code tab → the preview
 * renders → QA ran → a version exists → a learned shortcut shows in Shortcuts → settings persist across
 * a reload → standalone HTML export → offline reload after the service worker installed. It also
 * asserts no console errors and that the API key is sent only to api.anthropic.com.
 *
 * Screenshots (deviceScaleFactor 2) go to --shots (default <out>/shots). Exits 1 when a check fails.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILDER_SUMMARY, FOLLOWUP_PROMPT, FOLLOWUP_REPLACE, FOLLOWUP_SUMMARY, INDEX_HTML, LIBRARIAN_ANSWER, MAIN_JS, PROMPT } from './lib/fixture.mjs';
import { createAnthropicMock, MODELS } from './lib/mock-anthropic.mjs';
import { serveStatic } from './lib/server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const flag = (name) => argv.includes(name);

const PORT = Number(opt('--port', process.env.E2E_PORT ?? '5190'));
const OUT = path.resolve(opt('--out', process.env.E2E_OUT ?? path.join(os.tmpdir(), 'codevid-e2e')));
const SHOTS = path.resolve(opt('--shots', process.env.E2E_SHOTS ?? path.join(OUT, 'shots')));
const DIST = path.join(OUT, 'dist');
const DOWNLOADS = path.join(OUT, 'downloads');
/** A syntactically plausible key that is unique enough to find anywhere it leaks. */
const API_KEY = 'sk-ant-api03-E2eTestKey_0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN-QRSTUVWXYZ_e2eAA';
const VIEWPORT = { width: 390, height: 844 };

function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_MODULE_DIR, '/opt/node-tools/node_modules/'].filter(Boolean);
  for (const dir of dirs) {
    try {
      return createRequire(dir.endsWith(path.sep) ? dir : dir + path.sep)('playwright');
    } catch {
      // try the next one
    }
  }
  throw new Error('Playwright is not installed. Set PLAYWRIGHT_MODULE_DIR to a node_modules folder that contains it.');
}

// ───────────────────────────── bookkeeping ─────────────────────────────

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  const d = detail === '' || detail === undefined ? '' : `  — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 600);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d}`);
  return Boolean(ok);
}
function note(message) {
  console.log(`      ${message}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name, opts = {}) {
  const file = path.join(SHOTS, `${name}.png`);
  try {
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', ...opts });
  } catch (e) {
    note(`screenshot ${name} failed: ${e.message}`);
  }
  return file;
}

/** Run a scenario; a throw fails it with the message (and a screenshot) but later scenarios still run. */
async function scenario(page, name, fn) {
  console.log(`\n── ${name}`);
  try {
    await fn();
  } catch (e) {
    check(`${name}: completed without exceptions`, false, e?.message?.split('\n')[0] ?? String(e));
    await shot(page, `zz-failure-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`);
    if (process.env.E2E_DEBUG) console.log(e);
  }
}

// ───────────────────────────── build + serve ─────────────────────────────

function buildApp() {
  const env = { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' };
  if (!existsSync(path.join(root, 'public/runtime/codevid.js')) || flag('--build-runtime')) {
    console.log('Building the runtime (node runtime/build.mjs)…');
    execFileSync('node', ['runtime/build.mjs'], { cwd: root, env, stdio: 'inherit' });
  }
  console.log(`Building the app (vite build → ${DIST})…`);
  // --bypass-lock: other Vite processes may be running for this checkout.
  execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir', '--logLevel', 'warn', '--bypass-lock'], { cwd: root, env, stdio: 'inherit' });
}

// ───────────────────────────── page helpers ─────────────────────────────

async function waitForHash(page, re, timeout = 15_000) {
  await page.waitForFunction((src) => new RegExp(src).test(location.hash), re.source, { timeout });
  return page.evaluate(() => location.hash);
}

/** Scroll an element's top into view under sticky headers, then let animations settle. */
async function scrollToSelector(page, selector, offset = 0) {
  await page.evaluate(
    ({ selector, offset }) => {
      const el = document.querySelector(selector);
      if (!el) return;
      const y = el.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
    },
    { selector, offset },
  );
  await sleep(250);
}

/** Pixel statistics of a PNG (decoded in the page): mean luminance, spread and distinct colours. */
async function imageStats(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let sum = 0;
    let sum2 = 0;
    const colours = new Set();
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sum += l;
      sum2 += l * l;
      if (i % 64 === 0) colours.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
    }
    const mean = sum / n;
    return { width: c.width, height: c.height, mean, sd: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), colours: colours.size };
  }, png.toString('base64'));
}

/** The visible preview iframe of the Studio player and its Playwright frame. */
async function previewFrame(page) {
  const handle = await page.waitForSelector('.sd-player iframe, iframe[title*="review" i]', { timeout: 20_000 });
  return { handle, frame: await handle.contentFrame() };
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  mkdirSync(DOWNLOADS, { recursive: true });
  if (!flag('--skip-build') || !existsSync(path.join(DIST, 'index.html'))) buildApp();

  const server = await serveStatic(DIST, PORT);
  const BASE = server.url;
  console.log(`Serving ${DIST} on ${BASE}`);
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  let context;
  try {
    context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      timezoneId: 'Europe/London',
      colorScheme: 'dark',
      acceptDownloads: true,
      serviceWorkers: 'allow',
    });

    // ── network: mock Anthropic, keep everything else local, watch where the key goes
    let builderSecondTurn = null;
    const builderSecondTurnSeen = new Promise((resolve) => (builderSecondTurn = resolve));
    const mock = createAnthropicMock({
      apiKey: API_KEY,
      onRequest: (entry) => {
        if (entry.role === 'builder' && entry.step === 'preview') builderSecondTurn();
      },
    });
    await context.route('https://api.anthropic.com/**', (route) => mock.handle(route));
    // Web fonts the runtime may request: answer with an empty stylesheet (no external network here).
    await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
      route.fulfill({ status: 200, headers: { 'content-type': 'text/css', 'access-control-allow-origin': '*' }, body: '/* e2e: no web fonts */' }),
    );
    const external = [];
    const keyLeaks = [];
    context.on('request', (req) => {
      const url = req.url();
      let host = '';
      try {
        host = new URL(url).host;
      } catch {
        host = '';
      }
      const local = url.startsWith(BASE) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:') || url.startsWith('file:');
      if (!local) external.push(`${req.method()} ${host}${new URL(url).pathname}`);
      const headers = req.headers();
      const carries = url.includes(API_KEY) || Object.values(headers).some((v) => String(v).includes(API_KEY)) || (req.postData() ?? '').includes(API_KEY);
      if (carries && host !== 'api.anthropic.com') keyLeaks.push(`${req.method()} ${url.slice(0, 120)}`);
    });

    const page = await context.newPage();
    const consoleErrors = [];
    const consoleWarnings = [];
    page.on('console', (msg) => {
      const text = msg.text();
      if (text.includes(API_KEY)) keyLeaks.push(`console.${msg.type()}: ${text.slice(0, 80)}`);
      if (msg.type() === 'error') consoleErrors.push(`${text.slice(0, 300)} @ ${msg.location()?.url ?? ''}`);
      else if (msg.type() === 'warning') consoleWarnings.push(text.slice(0, 300));
    });
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

    let projectId = null;
    let projectHash = null;

    // ═════════════════════ 1. Onboarding ═════════════════════
    await scenario(page, 'Onboarding with an API key', async () => {
      await page.goto(`${BASE}/`);
      await waitForHash(page, /^#\/onboarding/);
      await page.waitForSelector('.ob-screen');
      await sleep(600);
      await shot(page, '01-onboarding-welcome');
      await page.getByRole('button', { name: 'Get started' }).click();
      const keyField = page.getByLabel('Anthropic API key');
      await keyField.waitFor();
      await sleep(400);
      await shot(page, '02-onboarding-connect');
      await keyField.fill(API_KEY);
      await page.getByRole('button', { name: /save/i }).first().click();
      await page.locator('.ob-models').waitFor({ timeout: 15_000 });
      const found = (await page.locator('.ob-connect').innerText()).replace(/\s+/g, ' ');
      const pills = await page.locator('.ob-models li').allInnerTexts();
      check(
        'models listed from the mocked Models API',
        found.includes(`Connected. ${MODELS.length} models available`) && ['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5', 'Fable 5.2'].every((n) => pills.includes(n)) && !pills.includes('Opus 5.5'),
        `${found.match(/Connected[^.]*\.[^.]*\./)?.[0] ?? 'no status'} | ${pills.join(', ')}`,
      );
      check('the Models API was called with the key', mock.log.some((e) => e.role === 'models'));
      await page.locator('.ob-models').scrollIntoViewIfNeeded();
      await sleep(300);
      await shot(page, '03-onboarding-connected');
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('button', { name: /Skip for now|Continue/ }).waitFor();
      await sleep(400);
      await shot(page, '04-onboarding-media');
      await page.getByRole('button', { name: /Skip for now|Continue/ }).click();
      await page.getByRole('button', { name: 'Start creating' }).waitFor();
      await sleep(400);
      await shot(page, '05-onboarding-finish');
      await page.getByRole('button', { name: 'Start creating' }).click();
      await waitForHash(page, /^#\/projects/);
      check('onboarding ends on the Projects screen', true);
      await sleep(800);
      await shot(page, '06-projects-empty');
    });

    // ═════════════════════ 2. Create a project and run ═════════════════════
    const statuses = [];
    await scenario(page, 'Create a project and run it', async () => {
      const field = page.locator('.pj-composer--hero textarea');
      await field.fill(PROMPT);
      await page.locator('.pj-composer--hero .pj-composer__go').click();
      projectHash = await waitForHash(page, /^#\/studio\//, 20_000);
      projectId = decodeURIComponent(projectHash.split('/')[2]);
      check('Create opens the new project in the Studio', Boolean(projectId), projectHash);

      // Follow the run pill while the run progresses.
      let polling = true;
      const poll = (async () => {
        while (polling) {
          const label = await page
            .locator('.sd-runpill')
            .first()
            .innerText({ timeout: 500 })
            .catch(() => null);
          const text = label?.replace(/\s+/g, ' ').trim();
          if (text && statuses.at(-1) !== text) statuses.push(text);
          await sleep(150);
        }
      })();

      await Promise.race([builderSecondTurnSeen, sleep(60_000)]);
      await sleep(1200);
      await shot(page, '08-studio-running');
      const runningCard = await page.locator('article.sd-run').last().innerText().catch(() => '');
      check('the activity feed shows the builder working (tool calls streamed)', /index\.html|main\.js/.test(runningCard), runningCard.replace(/\s+/g, ' ').slice(0, 200));

      // The run ends with the summary as a chat message (rendered as Markdown, so match its plain text).
      const summaryText = BUILDER_SUMMARY.replace(/\*\*|__|`/g, '').slice(0, 40);
      try {
        await page.locator('.sd-msg--assistant', { hasText: summaryText }).first().waitFor({ timeout: 180_000 });
      } finally {
        polling = false;
        await poll;
      }
      check('run status progressed through the pipeline', statuses.length >= 2, statuses.join(' → '));
      await sleep(800);
      await shot(page, '09-studio-done');
      // Scroll the chat feed to the top like a user would (a wheel first, so the feed doesn't stick to the bottom).
      await page.evaluate(() => {
        const feed = document.querySelector('.sd-chat');
        feed?.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
        feed?.scrollTo({ top: 0 });
      });
      await sleep(300);
      await shot(page, '09b-studio-done-top');

      const roles = mock.log.map((e) => e.role);
      check('router call (structured output)', mock.log.some((e) => e.role === 'router' && e.format), roles.join(','));
      const builder = mock.log.filter((e) => e.role === 'builder');
      check('builder ran a 3-turn tool loop (write → run_preview → summary)', builder.map((e) => e.step).join(',') === 'write,preview,summary', builder.map((e) => e.step).join(','));
      check(
        'builder requests use adaptive thinking, effort, eager tool streaming and no sampling params',
        builder.every((e) => e.thinking?.type === 'adaptive' && e.effort && e.eagerTools && e.sampling.length === 0),
        builder.map((e) => ({ thinking: e.thinking, effort: e.effort, eager: e.eagerTools })),
      );
      const writes = builder[1]?.toolResults ?? [];
      check('write_file results came back without errors', writes.length >= 2 && writes.every((r) => !r.isError), writes.map((r) => r.text.slice(0, 80)));
      const previewResult = builder[2]?.toolResults?.at(-1);
      check('run_preview ran the project headlessly in the real runtime: no errors', previewResult && !previewResult.isError && /^No errors/.test(previewResult.text), previewResult?.text?.slice(0, 200));
      check('run_preview returned captured frames to the model', (previewResult?.images ?? 0) > 0, `${previewResult?.images ?? 0} image(s)`);
      const review = mock.log.find((e) => e.role === 'review');
      check('QA vision review ran with screenshots', review && review.images > 0 && review.format, review ? `${review.images} image(s)` : 'no review request');
      check('librarian ran', mock.log.some((e) => e.role === 'librarian'));
      check('no unexpected requests to the API', mock.log.every((e) => e.role !== 'other'), roles.join(','));
    });

    // ═════════════════════ 3. Studio tabs ═════════════════════
    await scenario(page, 'Code tab shows the written files', async () => {
      await page.getByRole('tab', { name: /Code/ }).click();
      await waitForHash(page, /\/code$/);
      await page.getByText('main.js', { exact: false }).first().waitFor();
      const panel = await page.locator('.sd-panel').innerText();
      check('Code tab lists index.html and main.js', panel.includes('index.html') && panel.includes('main.js'), panel.replace(/\s+/g, ' ').slice(0, 160));
      await sleep(300);
      await shot(page, '10-studio-code');
      await page.locator('.sd-panel').getByText('main.js').first().click();
      await sleep(600);
      const editor = await page.locator('.sd-panel textarea, .sd-panel [contenteditable="true"]').first().inputValue().catch(() => '');
      check('main.js opens with the code the agent wrote', editor.includes("CV.text.create('NEON PULSE'") || (await page.locator('.sd-panel').innerText()).includes('NEON PULSE'));
      await shot(page, '11-studio-code-editor');
      const back = page.locator('.sd-panel').getByRole('button', { name: /back|files/i }).first();
      if (await back.isVisible().catch(() => false)) await back.click();
    });

    await scenario(page, 'Preview renders the project', async () => {
      await page.getByRole('tab', { name: /Chat/ }).click();
      const { frame } = await previewFrame(page);
      check('preview iframe is sandboxed without same-origin', await page.evaluate(() => {
        const f = document.querySelector('.sd-player iframe') ?? document.querySelector('iframe');
        const s = f?.getAttribute('sandbox') ?? '';
        return s.includes('allow-scripts') && !s.includes('allow-same-origin');
      }));
      await frame.waitForFunction(() => window.CV && document.querySelector('canvas'), null, { timeout: 30_000 });
      await sleep(2500);
      const player = page.locator('.sd-player').first();
      const png = await player.screenshot({ animations: 'allow' });
      writeFileSync(path.join(SHOTS, '12-preview-player.png'), png);
      const stats = await imageStats(page, png);
      check('the preview shows a rendered frame (not blank)', stats.sd > 12 && stats.colours > 24, stats);
      const info = await frame.evaluate(() => ({ time: window.CV?.clock?.time ?? null, duration: window.CV?.clock?.duration ?? null, playing: window.CV?.clock?.playing ?? null }));
      check('the piece runs in the preview (clock advancing, 8 s long)', info.time > 0 && Math.round(info.duration) === 8, info);
      await shot(page, '12b-studio-preview');
    });

    await scenario(page, 'QA, versions and run details', async () => {
      const chat = await page.locator('.sd-panel').innerText();
      check('the run card reports the QA result', /check|review|QA/i.test(chat), chat.replace(/\s+/g, ' ').slice(0, 300));
      await page.getByRole('tab', { name: /History/ }).click();
      await waitForHash(page, /\/history$/);
      await sleep(500);
      const history = await page.locator('.sd-panel').innerText();
      check('a version snapshot exists for the run', history.includes(PROMPT.slice(0, 24)) || /version/i.test(history), history.replace(/\s+/g, ' ').slice(0, 200));
      await shot(page, '13-studio-history');
      await page.getByRole('tab', { name: /Assets/ }).click();
      await waitForHash(page, /\/assets$/);
      await sleep(500);
      await shot(page, '14-studio-assets');
    });

    // ═════════════════════ 4. Export ═════════════════════
    await scenario(page, 'Export standalone HTML', async () => {
      await page.getByRole('button', { name: 'Export' }).click();
      await page.getByText('Standalone HTML').waitFor();
      await sleep(600);
      await shot(page, '15-export-sheet');
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByText('Standalone HTML').click()]);
      const file = path.join(DOWNLOADS, download.suggestedFilename() || 'export.html');
      await download.saveAs(file);
      const html = readFileSync(file, 'utf8');
      check('standalone HTML downloaded', html.length > 50_000 && /<html/i.test(html), `${download.suggestedFilename()} ${Math.round(html.length / 1024)} KB`);
      check('standalone HTML contains the project code and the runtime', html.includes("CV.text.create('NEON PULSE'") && html.includes('__CV_BOOT__'));
      check('standalone HTML does not contain the API key', !html.includes(API_KEY));
      const viewer = await context.newPage();
      const viewerErrors = [];
      viewer.on('pageerror', (e) => viewerErrors.push(e.message));
      viewer.on('console', (m) => m.type() === 'error' && viewerErrors.push(m.text()));
      await viewer.goto(`file://${file}`);
      await viewer.waitForFunction(() => window.CV && document.querySelector('canvas'), null, { timeout: 30_000 });
      await sleep(2500);
      const png = await viewer.screenshot();
      writeFileSync(path.join(SHOTS, '16-export-standalone-opened.png'), png);
      const stats = await imageStats(page, png);
      check('the exported file plays on its own', stats.sd > 12 && viewerErrors.length === 0, { ...stats, errors: viewerErrors.slice(0, 3) });
      await viewer.close();
      await page.keyboard.press('Escape');
      await sleep(400);
    });

    // ═════════════════════ 5. Projects + Shortcuts ═════════════════════
    await scenario(page, 'Projects list with the new project', async () => {
      await page.goto(`${BASE}/#/projects`);
      await page.locator('.pj-card, [class*="pj-card"]').first().waitFor({ timeout: 15_000 });
      await sleep(800);
      const cards = await page.locator('.pj-card, [class*="pj-card"]').first().innerText();
      check('the project card is listed', cards.length > 0, cards.replace(/\s+/g, ' ').slice(0, 120));
      await shot(page, '07-projects-filled');
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
      await sleep(300);
      await shot(page, '07b-projects-filled-scrolled');
    });

    await scenario(page, 'Learned shortcut appears in Shortcuts', async () => {
      await page.goto(`${BASE}/#/shortcuts`);
      await page.waitForSelector('.sc-screen, [class*="sc-"]', { timeout: 15_000 });
      await sleep(1000);
      await shot(page, '17-shortcuts-list');
      const learned = LIBRARIAN_ANSWER.shortcuts;
      const text = await page.locator('body').innerText();
      const visible = learned.filter((s) => text.includes(s.title) || text.includes(s.name));
      check('learned shortcuts are listed in the library', visible.length >= 1, `${visible.map((s) => s.name).join(', ') || 'none'} of ${learned.map((s) => s.name).join(', ')}`);
      const target = page.getByText(learned[0].title).first();
      if (await target.isVisible().catch(() => false)) {
        await target.click();
      } else {
        await page.getByText(learned[1].title).first().click();
      }
      await waitForHash(page, /^#\/shortcuts\/.+/);
      await sleep(700);
      await shot(page, '18-shortcut-detail');
      const detail = await page.locator('body').innerText();
      check('shortcut detail shows its content', /beatRings|neonTitleSting/.test(detail), detail.replace(/\s+/g, ' ').slice(0, 160));
    });

    // ═════════════════════ 5b. A follow-up change ═════════════════════
    await scenario(page, 'Ask for a change (second run in the project)', async () => {
      await page.goto(`${BASE}/${projectHash}`);
      await page.getByRole('tab', { name: /Chat/ }).click();
      const field = page.locator('.sd-composer textarea');
      await field.waitFor({ timeout: 15_000 });
      await field.fill(FOLLOWUP_PROMPT);
      await sleep(300);
      await shot(page, '09c-studio-followup-typed');
      await page.getByRole('button', { name: 'Send' }).click();
      // Done when the summary is posted as a chat message (after QA and learning).
      await page.locator('.sd-msg--assistant', { hasText: FOLLOWUP_SUMMARY.slice(0, 40) }).first().waitFor({ timeout: 120_000 });
      await sleep(800);
      await shot(page, '09d-studio-followup-done');

      const followup = mock.log.filter((e) => e.role === 'builder' && (e.step === 'edit' || e.step === 'followup-summary'));
      const edit = followup.find((e) => e.step === 'followup-summary')?.toolResults?.at(-1);
      check('the change ran as an edit (edit_file on main.js, no rewrite)', followup.map((e) => e.step).join(',') === 'edit,followup-summary' && edit && !edit.isError, edit?.text?.slice(0, 120) ?? followup.map((e) => e.step).join(','));
      const learnedAgain = mock.log.filter((e) => e.role === 'librarian').length;
      check('QA and the librarian ran again for the second run', mock.log.filter((e) => e.role === 'review').length >= 2 && learnedAgain >= 2, `reviews ${mock.log.filter((e) => e.role === 'review').length}, librarian ${learnedAgain}`);

      // The player picks up the edit by itself.
      let updated = false;
      for (let i = 0; i < 40 && !updated; i++) {
        const { frame } = await previewFrame(page);
        updated = await frame.evaluate((needle) => document.documentElement.outerHTML.includes(needle), FOLLOWUP_REPLACE).catch(() => false);
        if (!updated) await sleep(500);
      }
      check('the preview reloaded with the edited code', updated);

      await page.getByRole('tab', { name: /History/ }).click();
      await waitForHash(page, /\/history$/);
      await sleep(500);
      const labels = await page.locator('.sd-ver .sd-ver__label').allInnerTexts();
      check('History has a second version for the change', labels.length === 2 && labels.some((l) => l.startsWith(FOLLOWUP_PROMPT.slice(0, 24))), labels);
      await shot(page, '13b-studio-history-two-versions');
      await page.getByRole('tab', { name: /Chat/ }).click();
    });

    // ═════════════════════ 6. Settings ═════════════════════
    await scenario(page, 'Settings sections and persistence', async () => {
      await page.goto(`${BASE}/#/settings`);
      await page.waitForSelector('.st-screen, [class*="st-"]', { timeout: 15_000 });
      await sleep(800);
      await shot(page, '19-settings-top');
      const sections = ['connection', 'models', 'providers', 'learning', 'quality', 'interface', 'defaults', 'storage', 'about'];
      const missing = [];
      for (const id of sections) {
        if (!(await page.locator(`#st-${id}`).count())) {
          missing.push(id);
          continue;
        }
        await scrollToSelector(page, `#st-${id}`, 112);
        await shot(page, `20-settings-${id}`);
      }
      check('all nine settings sections render', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : sections.join(', '));
      // Models: the picker lists the mocked models.
      await scrollToSelector(page, '#st-models', 112);
      const live = (await page.locator('#st-models').innerText()).replace(/\s+/g, ' ');
      await page.locator('#st-models .st-picker').click();
      await page.locator('.st-models').waitFor({ timeout: 10_000 });
      await sleep(500);
      await shot(page, '20b-settings-model-picker');
      const options = (await page.locator('.st-models').innerText()).replace(/\s+/g, ' ');
      check(
        'Models section offers the live models from the API',
        /Live list from Anthropic/.test(live) && ['Opus 5.6', 'Opus 5.5', 'Sonnet 5.6', 'Haiku 5.5', 'Fable 5.2'].every((n) => options.includes(n)),
        options.slice(0, 220),
      );
      await page.keyboard.press('Escape');
      await sleep(500);

      // A deep link lands on its section (and the jump bar follows).
      await page.goto(`${BASE}/#/settings/interface`);
      await page.waitForSelector('#st-interface', { timeout: 15_000 });
      await sleep(900);
      const deep = await page.evaluate(() => {
        const r = document.querySelector('#st-interface')?.getBoundingClientRect();
        const on = document.querySelector('.st-nav__tab--on')?.textContent?.trim();
        return { top: r ? Math.round(r.top) : null, on };
      });
      check('#/settings/interface deep link scrolls to its section', deep.top !== null && deep.top >= 0 && deep.top < 400 && deep.on === 'Interface', deep);

      // Change two settings, reload, read them back.
      const haptics = page.getByRole('switch', { name: 'Haptics' });
      const thinking = page.getByRole('switch', { name: "Show Claude's thinking" });
      const toggle = (label) => page.locator('label.k-toggle', { hasText: label }).first().click();
      const before = { haptics: await haptics.isChecked(), thinking: await thinking.isChecked() };
      await toggle('Haptics');
      await toggle("Show Claude's thinking");
      await sleep(800);
      await page.reload();
      await page.waitForSelector('#st-interface', { timeout: 15_000 });
      await sleep(800);
      const after = { haptics: await haptics.isChecked(), thinking: await thinking.isChecked() };
      check('settings persist across a reload', before.haptics !== after.haptics && before.thinking !== after.thinking, { before, after });
      const stored = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('codevid');
            open.onsuccess = () => {
              const db = open.result;
              const names = [...db.objectStoreNames];
              resolve(names);
            };
            open.onerror = () => resolve([]);
          }),
      );
      note(`IndexedDB stores: ${stored.join(', ')}`);
      // Restore the defaults for the rest of the run.
      await toggle('Haptics');
      await toggle("Show Claude's thinking");
      await sleep(600);
      const restored = { haptics: await haptics.isChecked(), thinking: await thinking.isChecked() };
      check('settings toggles back', restored.haptics === before.haptics && restored.thinking === before.thinking, restored);
    });

    // ═════════════════════ 7. Offline ═════════════════════
    await scenario(page, 'Offline reload after the service worker installed', async () => {
      const sw = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return { supported: false };
        const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 20_000))]);
        for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
        return { supported: true, active: Boolean(reg?.active), controlled: Boolean(navigator.serviceWorker.controller) };
      });
      check('service worker installed and controls the page', sw.active && sw.controlled, sw);
      const cached = await page.evaluate(async () => {
        const keys = await caches.keys();
        let count = 0;
        for (const k of keys) count += (await (await caches.open(k)).keys()).length;
        return { caches: keys.length, entries: count };
      });
      note(`cache storage: ${JSON.stringify(cached)}`);
      await context.setOffline(true);
      await page.goto(`${BASE}/#/projects`);
      await page.locator('.pj-card, [class*="pj-card"]').first().waitFor({ timeout: 20_000 });
      const offlineText = await page.locator('body').innerText();
      check('the app loads offline with the project list', offlineText.length > 0, offlineText.replace(/\s+/g, ' ').slice(0, 120));
      await sleep(500);
      await shot(page, '21-offline-projects');
      await page.goto(`${BASE}/${projectHash}/code`);
      await page.getByText('main.js').first().waitFor({ timeout: 20_000 });
      check('an existing project opens offline (files from IndexedDB)', true);
      // Browsers don't serve sandboxed frames from the service worker: the player says so.
      const notice = page.locator('.sd-player').getByText('The player needs a connection');
      const explained = await notice.waitFor({ timeout: 10_000 }).then(() => true, () => false);
      await sleep(500);
      await shot(page, '22-offline-studio');
      check('offline, the player explains it needs a connection (no blank frame)', explained);
      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      let recovered = false;
      for (let i = 0; i < 60 && !recovered; i++) {
        // The host may swap the iframe element when it reloads: look it up each time.
        const frame = await (await page.$('.sd-player iframe'))?.contentFrame();
        recovered = Boolean(await frame?.evaluate(() => Boolean(window.CV?.clock && window.CV.clock.time > 0)).catch(() => false));
        if (!recovered) await sleep(500);
      }
      check('back online, the player loads by itself', recovered && !(await notice.isVisible().catch(() => false)));
    });

    // ═════════════════════ 8. Global assertions ═════════════════════
    console.log('\n── Global checks');
    check('mock saw well-formed requests (headers, streaming, no sampling params)', mock.problems.length === 0, mock.problems.slice(0, 5));
    check('API key sent only to api.anthropic.com (and never logged)', keyLeaks.length === 0, keyLeaks.slice(0, 5));
    const externalHosts = [...new Set(external.map((e) => e.split(' ')[1].split('/')[0]))];
    check('no network traffic to hosts other than api.anthropic.com', externalHosts.every((h) => h === 'api.anthropic.com' || h.startsWith('fonts.')), externalHosts);
    const benign = (t) => /net::ERR_INTERNET_DISCONNECTED|Failed to load resource: net::ERR_INTERNET_DISCONNECTED/.test(t);
    const errors = consoleErrors.filter((t) => !benign(t));
    check('no console errors', errors.length === 0, errors.slice(0, 8));
    if (consoleWarnings.length) note(`console warnings (${consoleWarnings.length}): ${consoleWarnings.slice(0, 6).join(' | ')}`);
    writeFileSync(path.join(OUT, 'mock-log.json'), JSON.stringify(mock.log, null, 2));
  } finally {
    await context?.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    await server.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  if (failed.length) {
    console.log('Failed:');
    for (const f of failed) console.log(`  - ${f.name}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
