// End-to-end panel / keyboard suite for Lumen Deep.
// Serves the repo root statically, drives index.html in headless Chromium and checks every
// panel shortcut, cinema, photo, speed / tool keys, save, timeline rewind, Genome Lab release,
// lenses, and the phone "More" sheet. Fails on any console error or page error.
//
// Usage: node tests/e2e/panels.mjs   (or: npm run e2e:panels)
// Exits 0 with a skip message if Playwright is not installed.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { SCENARIOS } from '../../src/scenarios/scenarios.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.SMOKE_ROOT || path.join(__dirname, '..', '..'));

// ---------- load playwright (local, then NODE_PATH / global) ----------
async function loadChromium() {
  try { return (await import('playwright')).chromium; } catch {}
  const require = createRequire(import.meta.url);
  try { return require('playwright').chromium; } catch {}
  try {
    const globalRoot = execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return require(path.join(globalRoot, 'playwright')).chromium;
  } catch {}
  return null;
}

// ---------- static server ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
};
function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (urlPath.endsWith('/')) urlPath += 'index.html';
      const filePath = path.normalize(path.join(ROOT, urlPath));
      if (!filePath.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
      const data = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------- tiny test harness ----------
const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? '', ms: Date.now() - t0 });
  } catch (e) {
    results.push({ name, ok: false, detail: String(e && e.message || e).split('\n')[0].slice(0, 200), ms: Date.now() - t0 });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const wait = (page, ms) => page.waitForTimeout(ms);
async function until(page, fn, arg, msg, timeout = 3000) {
  try { await page.waitForFunction(fn, arg, { timeout, polling: 50 }); }
  catch { throw new Error(msg); }
}

async function newPage(browser, baseUrl, { width, height, mobile = false }, errors) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, acceptDownloads: true,
  });
  await context.addInitScript(() => { try { localStorage.setItem('lumen-deep:toured', '1'); } catch {} });
  const page = await context.newPage();
  const tag = `${width}x${height}`;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`[${tag}] HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.lumen, null, { timeout: 10000 });
  return { context, page };
}

// Per panel key: how to read "is it open". Modules exposed on window.lumen are read directly;
// chronicle/challenges/timeline panels aren't exposed, so read main's panel state via the
// top-bar toggle button's aria-pressed (ui.update mirrors chronPanel/chalPanel/tlPanel.visible).
const PANELS = [
  { key: 't', name: 'Tree (T)', probe: 'lumen:tree' },
  { key: 'e', name: 'Environment (E)', probe: 'lumen:controls' },
  { key: 'j', name: 'Chronicle (J)', probe: 'btn:chronicle' },
  { key: 'g', name: 'Field guide (G)', probe: 'lumen:guide' },
  { key: 'l', name: 'Genome lab (L)', probe: 'lumen:lab' },
  { key: 'a', name: 'Challenges (A)', probe: 'btn:challenges' },
  { key: 'y', name: 'Timeline (Y)', probe: 'btn:timeline' },
  { key: 'v', name: 'Lenses (V)', probe: 'lumen:lenses' },
];
const isOpen = (page, probe) => page.evaluate((p) => {
  const [kind, id] = p.split(':');
  if (kind === 'lumen') return !!window.lumen[id].visible;
  return document.querySelector(`.panel-btn-${id}`)?.getAttribute('aria-pressed') === 'true';
}, probe);
const waitOpen = (page, probe, want, msg) => until(page, ([p, w]) => {
  const [kind, id] = p.split(':');
  const v = kind === 'lumen' ? !!window.lumen[id].visible
    : document.querySelector(`.panel-btn-${id}`)?.getAttribute('aria-pressed') === 'true';
  return v === w;
}, [probe, want], msg);
const paused = (page) => page.evaluate(() => window.lumen.state.paused);

// ---------- desktop suite ----------
async function desktop(browser, baseUrl, errors) {
  const { context, page } = await newPage(browser, baseUrl, { width: 1600, height: 900 }, errors);
  const sc = SCENARIOS[1] || SCENARIOS[0];

  await check('desktop: start overlay visible', async () => {
    await page.locator('.start').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('button', { name: /^dive in/i }).waitFor({ state: 'visible', timeout: 3000 });
    assert(await page.evaluate(() => window.lumen.state.started === false), 'state.started already true');
  });

  await check(`desktop: scenario card loads "${sc.id}" (seed ${sc.seed})`, async () => {
    await page.locator(`.scn-card[data-scenario="${sc.id}"]`).click();
    await until(page, (s) => window.lumen.state.started && window.lumen.state.world.seed === s, sc.seed,
      'world seed did not become scenario seed');
    const info = await page.evaluate(() => ({ scen: window.lumen.state.world.scenario, url: location.search }));
    assert(info.scen === sc.id, `world.scenario=${info.scen}`);
    assert(new URLSearchParams(info.url).get('scenario') === sc.id, `url ${info.url}`);
    await page.locator('.start').waitFor({ state: 'detached', timeout: 3000 });
    return `seed ${sc.seed}`;
  });

  // Fresh load for "Dive in" (default world).
  await check('desktop: Dive in starts the sim', async () => {
    await page.goto(`${baseUrl}/index.html?seed=7`, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.lumen);
    await page.getByRole('button', { name: /^dive in/i }).click();
    await until(page, () => window.lumen.state.started, null, 'state.started false after Dive in');
    await page.locator('.start').waitFor({ state: 'detached', timeout: 3000 });
    const t0 = await page.evaluate(() => window.lumen.state.world.tick);
    await wait(page, 500);
    const t1 = await page.evaluate(() => window.lumen.state.world.tick);
    assert(t1 > t0, `tick did not advance (${t0} -> ${t1})`);
  });

  for (const p of PANELS) {
    await check(`desktop: ${p.name} opens, Esc closes, Space pauses`, async () => {
      assert(!(await isOpen(page, p.probe)), 'already open before key');
      await page.keyboard.press(p.key);
      await waitOpen(page, p.probe, true, `${p.key.toUpperCase()} did not open (visible stayed false)`);
      await page.keyboard.press('Escape');
      await waitOpen(page, p.probe, false, 'Escape did not close it');
      const before = await paused(page);
      await page.keyboard.press(' ');
      await until(page, (b) => window.lumen.state.paused !== b, before, `Space did not toggle paused (focus on ${await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName)})`);
      await page.keyboard.press(' ');
      await until(page, (b) => window.lumen.state.paused === b, before, 'second Space did not toggle back');
    });
  }

  await check('desktop: C starts cinema, a key exits', async () => {
    await page.keyboard.press('c');
    await until(page, () => window.lumen.director.enabled, null, 'director.enabled false after C');
    const before = await paused(page);
    await page.keyboard.press('x');
    await until(page, () => !window.lumen.director.enabled, null, 'key did not exit cinema');
    assert((await paused(page)) === before, 'exit key leaked through (paused changed)');
  });

  await check('desktop: K photo mode pauses, Esc restores', async () => {
    const before = await paused(page);
    assert(before === false, 'expected running before photo');
    await page.keyboard.press('k');
    await until(page, () => window.lumen.photo.active && window.lumen.state.paused, null, 'photo.active/paused not set');
    await page.keyboard.press('Escape');
    await until(page, () => !window.lumen.photo.active, null, 'Escape did not exit photo');
    assert((await paused(page)) === before, 'paused not restored after photo');
  });


  await check('desktop: speed keys 1-5', async () => {
    const want = [0.5, 1, 2, 4, 8];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(String(i + 1));
      await until(page, (v) => window.lumen.state.speed === v, want[i], `key ${i + 1} -> speed != ${want[i]}`);
    }
    await page.keyboard.press('2');   // back to 1x
  });

  await check('desktop: F / I switch tool', async () => {
    await page.keyboard.press('f');
    await until(page, () => window.lumen.state.tool === 'feed', null, 'F did not select feed');
    await page.keyboard.press('i');
    await until(page, () => window.lumen.state.tool === 'inspect', null, 'I did not select inspect');
  });

  await check('desktop: Ctrl+S downloads a .lumen file', async () => {
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }),
      page.keyboard.press('Control+s'),
    ]);
    const name = dl.suggestedFilename();
    assert(/\.lumen$/.test(name), `filename ${name}`);
    return name;
  });

  await check('desktop: timeline rewind 1 tide', async () => {
    // Pause the live loop, then advance ~2000 ticks by hand, letting the timeline snapshot.
    await page.evaluate(() => { window.lumen.state.paused = true; });
    await page.evaluate(() => {
      const L = window.lumen, w = L.state.world;
      for (let i = 0; i < 2000; i++) {
        L.step(w);
        const ev = L.drainEvents(w);
        L.chronicle.observe(ev, w);
        L.timeline.observe(w);
      }
    });
    const before = await page.evaluate(() => ({ tick: window.lumen.state.world.tick, snaps: window.lumen.timeline.snapshots.length }));
    assert(before.snaps > 0, 'timeline took no snapshots');
    await page.keyboard.press('y');
    await waitOpen(page, 'btn:timeline', true, 'Y did not open timeline');
    const btn = page.getByRole('button', { name: /rewind 1 tide/i });
    await btn.waitFor({ state: 'visible', timeout: 3000 });
    await until(page, () => !document.querySelector('.ld-tl-rewind')?.disabled, null, 'rewind button disabled');
    await btn.click();
    await until(page, (t) => window.lumen.state.world.tick < t, before.tick, 'tick did not decrease after rewind');
    const after = await page.evaluate(() => {
      const t = window.lumen.state.world.tick;
      const bad = window.lumen.chronicle.entries.filter((e) => e.tick > t);
      return { tick: t, bad: bad.length, n: window.lumen.chronicle.entries.length };
    });
    assert(after.bad === 0, `${after.bad} chronicle entries newer than tick ${after.tick}`);
    await page.keyboard.press('Escape');
    await waitOpen(page, 'btn:timeline', false, 'Escape did not close timeline');
    await page.evaluate(() => { window.lumen.state.paused = false; });
    return `tick ${before.tick} -> ${after.tick}, ${after.n} entries`;
  });

  await check('desktop: Genome lab release adds a designed species', async () => {
    const before = await page.evaluate(() => [...window.lumen.state.world.species.keys()]);
    await page.keyboard.press('l');
    await waitOpen(page, 'lumen:lab', true, 'L did not open lab');
    await page.getByRole('button', { name: /release/i }).click();
    await until(page, (n) => window.lumen.state.world.species.size === n + 1, before.length, 'species count did not go +1');
    const added = await page.evaluate((prev) => {
      const set = new Set(prev);
      return [...window.lumen.state.world.species.values()].filter((s) => !set.has(s.id)).map((s) => ({ id: s.id, designed: s.designed, name: s.name }));
    }, before);
    assert(added.length === 1, `new species: ${added.length}`);
    assert(added[0].designed === true, `designed=${added[0].designed}`);
    assert(!(await isOpen(page, 'lumen:lab')), 'lab still open after release');
    return added[0].name;
  });

  await check('desktop: V + lenses.cycle() changes renderer.lens', async () => {
    const l0 = await page.evaluate(() => window.lumen.renderer.lens);
    await page.keyboard.press('v');
    await waitOpen(page, 'lumen:lenses', true, 'V did not open lenses');
    const l1 = await page.evaluate(() => { window.lumen.lenses.cycle(); return window.lumen.renderer.lens; });
    assert(l1 !== l0, `lens unchanged (${l0})`);
    await page.keyboard.press('Escape');
    await waitOpen(page, 'lumen:lenses', false, 'Escape did not close lenses');
    return `${l0} -> ${l1}`;
  });

  await context.close();
}

// ---------- phone suite ----------
async function phone(browser, baseUrl, errors) {
  const { context, page } = await newPage(browser, baseUrl, { width: 390, height: 844, mobile: true }, errors);
  const noHScroll = () => page.evaluate(() => {
    const d = document.documentElement;
    return { sw: Math.max(d.scrollWidth, document.body.scrollWidth), w: window.innerWidth, sx: window.scrollX };
  });

  await check('phone: Dive in', async () => {
    await page.getByRole('button', { name: /^dive in/i }).click();
    await until(page, () => window.lumen.state.started, null, 'not started');
    await page.locator('.start').waitFor({ state: 'detached', timeout: 3000 });
  });

  await check('phone: More sheet -> Environment', async () => {
    const more = page.locator('button[aria-label*="More"]').first();
    await more.waitFor({ state: 'visible', timeout: 3000 });
    await more.click();
    await page.locator('#ld-more-sheet').waitFor({ state: 'visible', timeout: 3000 });
    const s = await noHScroll();
    assert(s.sw <= s.w, `horizontal overflow with sheet open: scrollWidth ${s.sw} > ${s.w}`);
    await page.locator('#ld-more-sheet .more-item[data-name="controls"]').click();
    await waitOpen(page, 'lumen:controls', true, 'Environment did not open from More');
  });

  await check('phone: no horizontal scroll', async () => {
    await wait(page, 400);
    const s = await noHScroll();
    assert(s.sw <= s.w, `scrollWidth ${s.sw} > innerWidth ${s.w}`);
    await page.evaluate(() => window.scrollTo(200, 0));
    const x = await page.evaluate(() => window.scrollX);
    assert(x === 0, `page scrolls horizontally (scrollX ${x})`);
    return `scrollWidth ${s.sw} / ${s.w}`;
  });

  await context.close();
}

async function main() {
  const chromium = await loadChromium();
  if (!chromium) {
    console.log('[panels] Playwright not available - skipping e2e panel suite.');
    process.exit(0);
  }
  const server = await startServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  console.log(`[panels] serving ${ROOT} at ${baseUrl}`);
  const errors = [];
  let browser;
  try {
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    await desktop(browser, baseUrl, errors);
    await phone(browser, baseUrl, errors);
  } catch (e) {
    results.push({ name: 'suite crashed', ok: false, detail: String(e && e.message || e).split('\n')[0], ms: 0 });
  } finally {
    if (browser) await browser.close();
    server.close();
  }
  results.push({ name: 'no console / page errors', ok: errors.length === 0, detail: errors.length ? `${errors.length} error(s)` : '', ms: 0 });

  const w = Math.max(...results.map((r) => r.name.length));
  console.log('');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(w)}  ${r.detail}`);
  for (const e of errors) console.log(`  ${e}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n[panels] ${results.length - failed}/${results.length} passed${failed ? ' - FAILED' : ''}`);
  process.exit(failed ? 1 : 0);
}

main();
