// End-to-end smoke test for Lumen Deep.
// Serves the repo root statically, opens index.html in headless Chromium,
// presses the "Dive" start button, lets the sim run, screenshots desktop +
// mobile viewports, and verifies canvas#view actually draws something.
//
// Usage: node tests/e2e/smoke.mjs   (or: npm run e2e)
// Exits 0 with a skip message if Playwright is not installed.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.SMOKE_ROOT || path.join(__dirname, '..', '..'));
const OUT = path.join(__dirname, 'out');
const RUN_MS = Number(process.env.SMOKE_RUN_MS || 6000);

// ---------- load playwright (local, then NODE_PATH / global) ----------
async function loadChromium() {
  try {
    return (await import('playwright')).chromium;
  } catch {}
  const require = createRequire(import.meta.url);
  try {
    return require('playwright').chromium;
  } catch {}
  try {
    const globalRoot = execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
    return require(path.join(globalRoot, 'playwright')).chromium;
  } catch {}
  return null;
}

// ---------- static server ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
};

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (urlPath.endsWith('/')) urlPath += 'index.html';
      const filePath = path.normalize(path.join(ROOT, urlPath));
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const data = await fs.readFile(filePath);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------- canvas check ----------
// Works for 2D canvases directly; for WebGL it falls back to drawing the
// canvas onto a scratch 2D canvas (needs preserveDrawingBuffer or same-frame read).
async function sampleCanvas(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas#view');
    if (!c) return { found: false };
    const w = c.width, h = c.height;
    if (!w || !h) return { found: true, w, h, nonBlank: false, reason: 'zero size' };
    let ctx2d = null;
    try {
      const probe = document.createElement('canvas');
      probe.width = w; probe.height = h;
      ctx2d = probe.getContext('2d');
      ctx2d.drawImage(c, 0, 0);
    } catch (e) {
      return { found: true, w, h, nonBlank: false, reason: 'drawImage failed: ' + e.message };
    }
    const { data } = ctx2d.getImageData(0, 0, w, h);
    const step = Math.max(1, Math.floor((w * h) / 20000)); // ~20k samples
    const first = [data[0], data[1], data[2], data[3]];
    let varied = 0, lit = 0, samples = 0, sum = 0;
    for (let i = 0; i < w * h; i += step) {
      const o = i * 4;
      const r = data[o], g = data[o + 1], b = data[o + 2], a = data[o + 3];
      samples++;
      const lum = (r + g + b) / 3;
      sum += lum;
      if (a > 0 && lum > 40) lit++;
      if (Math.abs(r - first[0]) + Math.abs(g - first[1]) + Math.abs(b - first[2]) + Math.abs(a - first[3]) > 12) varied++;
    }
    return {
      found: true, w, h, samples,
      variedPct: +(100 * varied / samples).toFixed(2),
      litPct: +(100 * lit / samples).toFixed(2),
      meanLum: +(sum / samples).toFixed(1),
      nonBlank: varied / samples > 0.001,
    };
  });
}

async function clickDive(page) {
  const btn = page.getByRole('button', { name: /^dive in/i }).first();
  try {
    await btn.waitFor({ state: 'visible', timeout: 5000 });
    await btn.click();
    return true;
  } catch {
    // Fallback: any clickable element whose text mentions "dive".
    return page.evaluate(() => {
      const el = [...document.querySelectorAll('button, [role=button], a')]
        .find((e) => /dive/i.test(e.textContent || ''));
      if (el) { el.click(); return true; }
      return false;
    });
  }
}

async function runPass(browser, baseUrl, { name, width, height, mobile }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: !!mobile,
    hasTouch: !!mobile,
  });
  const page = await context.newPage();
  const errors = [];
  const warnings = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    else if (msg.type() === 'warning') warnings.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()} (${req.failure()?.errorText})`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  const resp = await page.goto(`${baseUrl}/index.html`, { waitUntil: 'load' });
  if (!resp || !resp.ok()) {
    errors.push(`index.html failed to load (status ${resp?.status()})`);
  }
  const clicked = await clickDive(page);
  await page.waitForTimeout(RUN_MS);

  const shot = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: shot });
  const canvas = await sampleCanvas(page);
  await context.close();

  return { name, width, height, clicked, canvas, errors, warnings, shot };
}

async function main() {
  const chromium = await loadChromium();
  if (!chromium) {
    console.log('[smoke] Playwright not available - skipping e2e smoke test.');
    process.exit(0);
  }

  await fs.mkdir(OUT, { recursive: true });
  const server = await startServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  console.log(`[smoke] serving ${ROOT} at ${baseUrl}`);

  let browser;
  let failed = false;
  try {
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    const passes = [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 390, height: 844, mobile: true },
    ];
    for (const p of passes) {
      const r = await runPass(browser, baseUrl, p);
      console.log(`\n[smoke] ${r.name} ${r.width}x${r.height}`);
      console.log(`  dive button clicked: ${r.clicked}`);
      console.log(`  canvas: ${JSON.stringify(r.canvas)}`);
      console.log(`  screenshot: ${path.relative(process.cwd(), r.shot)}`);
      if (r.warnings.length) console.log(`  warnings: ${r.warnings.length}`);
      for (const e of r.errors) console.log(`  ERROR ${e}`);

      if (r.errors.length) failed = true;
      if (!r.clicked) { console.log('  FAIL no button matching /dive/i'); failed = true; }
      if (!r.canvas.found) { console.log('  FAIL canvas#view not found'); failed = true; }
      else if (!r.canvas.nonBlank) { console.log('  FAIL canvas#view appears blank'); failed = true; }
    }
  } catch (e) {
    console.error('[smoke] crashed:', e);
    failed = true;
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  console.log(failed ? '\n[smoke] FAILED' : '\n[smoke] PASSED');
  process.exit(failed ? 1 : 0);
}

main();
