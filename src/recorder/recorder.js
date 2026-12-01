// Clip recorder: captures the sim canvas to a WebM (or MP4) file via
// canvas.captureStream + MediaRecorder, with a small "Recording 0:07 / 0:15" indicator.
//
//   const rec = createRecorder({ canvas, notify: (m) => ui.toast(m, 3000) });
//   rec.start({ seconds: 15, fps: 30 }); rec.stop(); rec.toggle();
//   rec.recording (bool), rec.supported (bool)
//
// Only the canvas is captured; HUD chrome and this indicator never appear in the clip.

const STYLE_ID = 'ld-rec-style';
const BITRATE = 6_000_000;
const TYPES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
];

const CSS = `
.ld-rec-root {
  position: fixed;
  z-index: 1100;
  top: var(--ld-top, 64px);
  left: 50%;
  transform: translateX(-50%);
  display: flex; align-items: center; gap: 10px;
  padding: 4px 4px 4px 12px;
  font: 500 14px/1.2 var(--font-ui, "IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif);
  color: var(--ink, #CDD5D8);
  background: var(--hull, #0D151D);
  border: 1px solid var(--rule-2, #2A3A47);
  border-radius: var(--r-2, 6px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, .4);
  white-space: nowrap;
}
body:has(.mode-pill.show) .ld-rec-root { top: calc(var(--ld-top, 64px) + 40px); }
.ld-rec-root[hidden] { display: none; }
.ld-rec-dot {
  width: 8px; height: 8px; flex: none;
  border-radius: 50%;
  background: var(--accent, #E3A857);
  animation: ld-rec-blink 1.2s steps(2, jump-none) infinite;
}
@keyframes ld-rec-blink { 50% { opacity: .35; } }
.ld-rec-time { font-variant-numeric: tabular-nums; }
.ld-rec-time .ld-rec-limit { color: var(--ink-2, #84929A); }
.ld-rec-stop {
  appearance: none;
  min-height: 28px;
  padding: 0 10px;
  font: inherit; font-size: 12.5px; font-weight: 600;
  color: var(--accent-ink, #1A1206);
  background: var(--accent, #E3A857);
  border: 0;
  border-radius: var(--r-1, 2px);
  cursor: pointer;
}
.ld-rec-stop:hover { filter: brightness(1.08); }
.ld-rec-stop:focus-visible { outline: 2px solid var(--ink, #CDD5D8); outline-offset: 2px; }
@media (pointer: coarse) { .ld-rec-stop { min-height: 36px; } }
@media (prefers-reduced-motion: reduce) { .ld-rec-dot { animation: none; } }
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.append(s);
}

function pickType() {
  if (typeof MediaRecorder === 'undefined') return null;
  const ok = (t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } };
  return TYPES.find(ok) || null;
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function createRecorder({ canvas, notify = () => {} } = {}) {
  const mimeType = pickType();
  const supported = !!(canvas && typeof canvas.captureStream === 'function' && mimeType);

  let rec = null;
  let stream = null;
  let chunks = [];
  let limit = 15;
  let t0 = 0;
  let tickTimer = 0;
  let root = null, timeEl = null;

  function buildIndicator() {
    if (root) return;
    injectStyle();
    root = document.createElement('div');
    root.className = 'ld-rec-root';
    root.setAttribute('role', 'status');
    root.hidden = true;
    const dot = document.createElement('span');
    dot.className = 'ld-rec-dot';
    dot.setAttribute('aria-hidden', 'true');
    timeEl = document.createElement('span');
    timeEl.className = 'ld-rec-time';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ld-rec-stop';
    btn.textContent = 'Stop';
    btn.title = 'Stop recording and save the clip (R)';
    btn.addEventListener('click', () => stop());
    root.append(dot, timeEl, btn);
    document.body.append(root);
  }

  function render(elapsed) {
    timeEl.replaceChildren(
      document.createTextNode(`Recording ${fmt(Math.min(elapsed, limit))} `),
      Object.assign(document.createElement('span'), { className: 'ld-rec-limit', textContent: `/ ${fmt(limit)}` }),
    );
  }

  function tick() {
    const elapsed = (performance.now() - t0) / 1000;
    render(elapsed);
    if (elapsed >= limit) stop();
  }

  function releaseStream() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function finish() {
    clearInterval(tickTimer);
    tickTimer = 0;
    releaseStream();
    if (root) root.hidden = true;
    const type = (rec && rec.mimeType) || mimeType;
    rec = null;
    const blob = new Blob(chunks, { type });
    chunks = [];
    // A start requested while the previous clip was still being assembled.
    if (queuedStart) { const o = queuedStart; queuedStart = null; setTimeout(() => start(o), 0); }
    if (!blob.size) { notify('Recording failed: no frames captured'); return; }
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const name = `lumen-deep-${stamp()}.${ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    notify(`Clip saved: ${name} (${(blob.size / 1048576).toFixed(1)} MB)`);
  }

  function start({ seconds = 15, fps = 30 } = {}) {
    if (rec) return false;
    if (!supported) { notify('Recording is not supported in this browser'); return false; }
    limit = Math.max(1, +seconds || 15);
    try {
      stream = canvas.captureStream(fps);
      rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITRATE });
    } catch (err) {
      releaseStream();
      rec = null;
      notify(`Recording failed: ${err.message}`);
      return false;
    }
    chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = finish;
    rec.onerror = (e) => { notify(`Recording failed: ${e.error?.message || 'encoder error'}`); };
    rec.start(1000);
    t0 = performance.now();
    buildIndicator();
    render(0);
    root.hidden = false;
    tickTimer = setInterval(tick, 250);
    return true;
  }

  function stop() {
    if (!rec || rec.state === 'inactive') return;
    clearInterval(tickTimer);
    tickTimer = 0;
    try { rec.stop(); } catch { finish(); }
  }

  let queuedStart = null;
  function toggle(opts) {
    if (rec && rec.state === 'inactive') { queuedStart = opts || {}; return; } // still saving the last clip
    if (rec) stop(); else start(opts);
  }

  return {
    start, stop, toggle,
    get recording() { return !!rec; },
    supported,
  };
}
