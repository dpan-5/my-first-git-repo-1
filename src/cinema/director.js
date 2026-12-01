// Lumen Deep — Cinematic mode: a documentary-style auto-director.
//
// createDirector({ renderer, overlayParent, canvas? }) -> {
//   enabled, start(), stop(), toggle(),
//   observe(events, world, frameDt),   // every frame; no-op while disabled
//   onStop(cb),                        // user interrupt or stop()
// }
// Drives renderer.camera directly (eased travel, slow push-in) and renderer.follow(id) for
// creature shots. Self-contained overlay (letterbox, lower-third caption, exit hint).

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const rand = (a, b) => a + Math.random() * (b - a);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const ZOOM_MIN = 0.25, ZOOM_MAX = 4;
const HUNT_RANGE = 120;
const HUNT_COS = Math.cos(Math.PI / 3);   // "ahead" = within ±60° of heading
const VENT_DRAW = 180;   // creatures this close to a vent count as "drawn to the heat"
const REEF_PAD = 30;     // creature within rock.r + 30 = sheltering by the reef
const SEASON_LINES = {
  Bloom: 'Light returns to the water — plankton thickens',
  Waning: 'The plankton thins; the grazers range further',
  Scarcity: 'Lean months in the deep — only the efficient endure',
  Return: 'Slowly, the drifting food comes back',
};

const STYLE = `
.ld-cine-root{position:fixed;inset:0;pointer-events:none;z-index:950;/* above HUD (10) + side panels (40), below modals (1000) */overflow:hidden;
  font-family:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Times New Roman",serif}
.ld-cine-bar{position:absolute;left:0;right:0;height:7vh;background:#000;
  transition:transform 1.3s cubic-bezier(.65,0,.25,1)}
.ld-cine-bar.top{top:0;transform:translateY(-101%);box-shadow:0 2px 24px rgba(0,0,0,.6)}
.ld-cine-bar.bot{bottom:0;transform:translateY(101%);box-shadow:0 -2px 24px rgba(0,0,0,.6)}
.ld-cine-root.on .ld-cine-bar{transform:none}
.ld-cine-cap{position:absolute;left:max(6vw,16px);right:max(6vw,16px);bottom:calc(7vh + clamp(14px,3vh,34px));
  color:#eef6ff;opacity:0;transform:translateY(8px);filter:blur(2px);
  transition:opacity .9s ease,transform 1.1s cubic-bezier(.2,.7,.2,1),filter .9s ease;
  text-shadow:0 1px 2px rgba(0,0,0,.9),0 0 18px rgba(0,10,30,.85)}
.ld-cine-cap.show{opacity:1;transform:none;filter:none}
.ld-cine-kicker{font-size:clamp(10px,1.15vw,13px);letter-spacing:.32em;text-transform:uppercase;
  font-style:normal;color:rgba(190,225,255,.78);margin-bottom:.45em;display:flex;align-items:center;gap:.8em}
.ld-cine-kicker::before{content:"";width:2.4em;height:1px;background:currentColor;opacity:.7}
.ld-cine-kicker:empty{display:none}
.ld-cine-line{font-style:italic;font-size:clamp(17px,2.3vw,30px);line-height:1.25;font-weight:400;max-width:34em}
.ld-cine-line i{font-style:normal;color:#fff;letter-spacing:.01em}
.ld-cine-line .ld-cine-dot{opacity:.55;padding:0 .25em;font-style:normal}
.ld-cine-hint{position:absolute;top:calc(7vh + 12px);right:max(16px,2vw);max-width:calc(100% - 32px);
  font:500 11px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.14em;
  color:rgba(230,240,255,.85);background:rgba(0,0,0,.35);padding:6px 10px;border-radius:999px;
  opacity:0;transition:opacity .8s ease}
.ld-cine-hint.show{opacity:1}
.ld-cine-hint b{color:#ff5468;font-weight:400;animation:ld-cine-rec 1.6s ease-in-out infinite}
@keyframes ld-cine-rec{50%{opacity:.25}}
body.ld-cinema-on .topbar,body.ld-cinema-on .panel,body.ld-cinema-on .ld-ctl,body.ld-cinema-on .ld-chron{
  opacity:0!important;pointer-events:none!important;transition:opacity .8s ease!important}
@media (max-width:699px){.ld-cine-hint{font-size:10px;letter-spacing:.1em}.ld-cine-cap{bottom:calc(7vh + 18px)}}
@media (prefers-reduced-motion:reduce){.ld-cine-bar,.ld-cine-cap{transition-duration:.01s;filter:none}.ld-cine-hint b{animation:none}}
`;

export function createDirector({ renderer, overlayParent = document.body, canvas = null } = {}) {
  // ---------- overlay ----------
  if (!document.getElementById('ld-cine-style')) {
    const st = document.createElement('style');
    st.id = 'ld-cine-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.className = 'ld-cine-root';
  root.setAttribute('aria-live', 'polite');
  root.innerHTML = `<div class="ld-cine-bar top"></div><div class="ld-cine-bar bot"></div>
    <div class="ld-cine-cap"><div class="ld-cine-kicker"></div><div class="ld-cine-line"></div></div>
    <div class="ld-cine-hint"><b>●</b> CINEMA — press C or click to exit</div>`;
  root.style.display = 'none';
  overlayParent.appendChild(root);
  const capEl = root.querySelector('.ld-cine-cap');
  const kickerEl = root.querySelector('.ld-cine-kicker');
  const lineEl = root.querySelector('.ld-cine-line');
  const hintEl = root.querySelector('.ld-cine-hint');

  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  let capTimer = null, capHide = null;
  function caption(kicker, html, delay = 650) {
    capEl.classList.remove('show');
    if (capTimer) clearTimeout(capTimer);
    if (capHide) clearTimeout(capHide);
    capTimer = later(() => {
      kickerEl.textContent = kicker || '';
      lineEl.innerHTML = html || '';
      capEl.classList.add('show');
      capHide = later(() => capEl.classList.remove('show'), 6500);
    }, delay);
  }

  // ---------- state ----------
  let enabled = false;
  const stopCbs = [];
  let world = null;
  let shot = null;          // current shot
  let clock = 0;            // seconds since start
  let sinceCut = 0;
  const interests = [];     // pending {kind, t, ...} from events
  const recentSubjects = []; // creature ids / bloom keys
  const recentKinds = [];

  function viewSize() {
    const el = canvas || overlayParent;
    return { W: el.clientWidth || window.innerWidth, H: el.clientHeight || window.innerHeight };
  }
  // Slightly wider framing on small screens.
  function zf() { const { W, H } = viewSize(); return clamp(Math.min(W, H) / 700, 0.75, 1); }
  function fitZoom() {
    const { W, H } = viewSize();
    return clamp(Math.min(W / world.width, H / world.height) * 0.94, ZOOM_MIN, ZOOM_MAX);
  }

  const speciesName = (sid) => esc(world?.species.get(sid)?.name || 'Unnamed');
  const role = (c) => (c.diet > 0.62 ? 'a hunter' : c.diet < 0.38 ? 'a grazer' : 'an omnivore');
  const dot = '<span class="ld-cine-dot">·</span>';
  const intro = (c, extra) => `<i>${speciesName(c.speciesId)}</i>${dot}${extra ?? `${role(c)}, generation ${c.generation | 0}`}`;
  const findC = (id) => (id == null || !world ? null : world.creatures.find((c) => c.id === id) || null);

  // ---------- shot construction ----------
  function beginShot(s, { travel } = {}) {
    const cam = renderer.camera;
    s.t = 0;
    s.from = { x: cam.x, y: cam.y, zoom: cam.zoom };
    const tgt = s.subjectId != null ? findC(s.subjectId) : s.pos;
    const d = tgt ? Math.hypot(tgt.x - cam.x, tgt.y - cam.y) : 0;
    s.travel = travel ?? clamp(1.3 + d / 900, 1.3, 3.4);
    // Pull out mid-travel when the target is off screen — reads as a deliberate camera move.
    const { W } = viewSize();
    const onScreen = d * Math.min(cam.zoom, s.zoom) < W * 0.45;
    s.hop = onScreen ? 0 : Math.log(clamp(1 - d / 3200, 0.42, 0.85));
    s.followed = false;
    renderer.follow(null);
    shot = s;
    sinceCut = 0;
    const key = keyOf(s);
    if (key != null) { recentSubjects.push(key); if (recentSubjects.length > 8) recentSubjects.shift(); }
    recentKinds.push(s.kind); if (recentKinds.length > 4) recentKinds.shift();
    caption(s.kicker, s.html, s.capDelay ?? 650);
  }

  // Subject identity for variety: creature id, or a place key ('vent:2') for location shots.
  function keyOf(c) { return c.key ?? c.subjectId ?? null; }

  function isKin(a, b) {
    return a.speciesId === b.speciesId || a.parentId === b.id || b.parentId === a.id || (a.parentId != null && a.parentId === b.parentId);
  }

  function candidates() {
    const out = [];
    const cs = world.creatures;
    if (!cs.length && !interests.length) return out;

    // Pending, still-fresh event interests.
    for (let i = interests.length - 1; i >= 0; i--) {
      const it = interests[i];
      const age = clock - it.t;
      if (age > (it.kind === 'speciation' ? 25 : it.kind === 'season' ? 12 : 18)) { interests.splice(i, 1); continue; }
      if (it.kind === 'season') {
        // pulled-back establishing shot of the whole ocean as the quarter turns
        out.push({
          kind: 'season', score: 6 - age * 0.2, pos: { x: world.width / 2, y: world.height / 2 }, zoom: fitZoom() / zf() * 0.96,
          dur: rand(7, 9), interest: it, capDelay: 900,
          kicker: 'The seasons turn', html: `The ${esc(it.name)} begins${dot}${SEASON_LINES[it.name] || 'the deep turns another quarter'}`,
        });
        continue;
      }
      if (it.kind === 'speciation') {
        const c = findC(it.id);
        if (!c) { interests.splice(i, 1); continue; }
        out.push({
          kind: 'speciation', score: 5.5 - age * 0.1, subjectId: c.id, zoom: 2.1, dur: rand(8, 12), interest: it,
          kicker: it.immigrant ? 'Newcomers' : 'Speciation',
          html: it.immigrant ? `Drifters from distant waters: <i>${esc(it.name)}</i>` : `A new species emerges: <i>${esc(it.name)}</i>`,
        });
      } else if (it.kind === 'bloom') {
        out.push({
          kind: 'bloom', score: 3.6 - age * 0.1, pos: { x: it.x, y: it.y }, zoom: 1.6, dur: rand(7, 10), interest: it,
          kicker: 'Bloom', html: 'A plankton bloom draws the drifters',
        });
      } else if (it.kind === 'extinction') {
        out.push({
          kind: 'extinction', score: 4.6 - age * 0.1, pos: { x: world.width / 2, y: world.height / 2 }, zoom: fitZoom() / zf(), dur: rand(7, 9), interest: it,
          kicker: 'Extinction', html: `The last of <i>${esc(it.name)}</i> is gone. The deep moves on.`,
        });
      }
    }
    if (!cs.length) return out;

    // Thermal vents: a wide-ish shot on the busiest vent (with some randomness).
    const vents = world.vents || [];
    if (vents.length) {
      let bestV = -1, bestN = -1, bestS = -1;
      vents.forEach((v, i) => {
        let n = 0;
        for (const c of cs) { const dx = c.x - v.x, dy = c.y - v.y; if (dx * dx + dy * dy < VENT_DRAW * VENT_DRAW) n++; }
        const sc = n + Math.random() * 2 + (v.output ?? 0.6);
        if (sc > bestS) { bestS = sc; bestV = i; bestN = n; }
      });
      const v = vents[bestV];
      out.push({
        kind: 'vent', key: `vent:${bestV}`, score: 1.5 + Math.min(bestN, 10) * 0.08, pos: { x: v.x, y: v.y }, zoom: 1.15, dur: rand(7, 10),
        kicker: 'Thermal vent',
        html: `A thermal vent — warm water, rich feeding${bestN >= 2 ? `${dot}${bestN} drawn to the heat` : ''}`,
      });
    }

    // The reef: someone lingering against a rock.
    const rocks = world.rocks || [];
    if (rocks.length) {
      const near = [];
      for (const c of cs) {
        for (let i = 0; i < rocks.length; i++) {
          const o = rocks[i], rr = o.r + REEF_PAD + (c.radius || 0);
          const dx = c.x - o.x, dy = c.y - o.y;
          if (dx * dx + dy * dy < rr * rr) { near.push({ c, o, i }); break; }
        }
      }
      if (near.length) {
        const fresh = near.filter((n) => !recentSubjects.includes(n.c.id));
        const pick = (fresh.length ? fresh : near)[(Math.random() * (fresh.length || near.length)) | 0];
        out.push({
          kind: 'reef', subjectId: pick.c.id, score: 1.45 + Math.min(near.length, 8) * 0.05, zoom: 1.6, dur: rand(6, 9),
          kicker: 'The reef',
          html: `${intro(pick.c, `${role(pick.c)}, sheltering by the reef`)}${near.length > 2 ? `${dot}${near.length} hug the rocks` : ''}`,
        });
      }
    }

    // The hunt: predator closing on smaller, non-kin prey ahead of it.
    let hunt = null, huntScore = 0;
    for (const p of cs) {
      if (p.diet <= 0.5) continue;
      const hx = Math.cos(p.angle), hy = Math.sin(p.angle);
      for (const q of cs) {
        if (q === p || q.radius >= p.radius) continue;
        const dx = q.x - p.x, dy = q.y - p.y;
        if (dx > HUNT_RANGE || dx < -HUNT_RANGE || dy > HUNT_RANGE || dy < -HUNT_RANGE) continue;
        const d = Math.hypot(dx, dy);
        if (d > HUNT_RANGE || d < 1) continue;
        if ((dx * hx + dy * hy) / d < HUNT_COS) continue;
        if (isKin(p, q)) continue;
        const s = 2.2 + (1 - d / HUNT_RANGE) + (p.diet - 0.5) + Math.min(p.kills, 6) * 0.06;
        if (s > huntScore) { huntScore = s; hunt = { p, q }; }
      }
    }
    if (hunt) {
      out.push({
        kind: 'hunt', score: huntScore, subjectId: hunt.p.id, preyId: hunt.q.id, zoom: 1.9, dur: rand(7, 11),
        kicker: 'The hunt', html: `${intro(hunt.p, `${role(hunt.p)}, closes on <i>${speciesName(hunt.q.speciesId)}</i>`)}`,
      });
    }

    // Lineage: most children, and the newest generation.
    let fertile = null, oldestLine = null, largest = null;
    for (const c of cs) {
      if (!fertile || c.children > fertile.children) fertile = c;
      if (!oldestLine || c.generation > oldestLine.generation) oldestLine = c;
      if (!largest || c.radius > largest.radius) largest = c;
    }
    if (fertile && fertile.children >= 3) {
      out.push({
        kind: 'lineage', score: 1.8 + Math.min(fertile.children, 12) * 0.15, subjectId: fertile.id, zoom: 2.1, dur: rand(7, 11),
        kicker: 'A dynasty', html: intro(fertile, `${role(fertile)}, parent of ${fertile.children}`),
      });
    }
    if (oldestLine && oldestLine.generation >= 2) {
      out.push({
        kind: 'generation', score: 2 + Math.min(oldestLine.generation, 60) * 0.02, subjectId: oldestLine.id, zoom: 2.2, dur: rand(6, 10),
        kicker: 'The long line', html: intro(oldestLine, `${role(oldestLine)}, generation ${oldestLine.generation | 0} — the furthest descendant alive`),
      });
    }
    if (largest) {
      out.push({
        kind: 'giant', score: 1.7, subjectId: largest.id, zoom: 1.5, dur: rand(6, 10),
        kicker: 'Giants of the deep', html: intro(largest),
      });
    }
    // A quiet portrait of someone random — keeps variety.
    const r = cs[(Math.random() * cs.length) | 0];
    out.push({ kind: 'portrait', score: 1.3, subjectId: r.id, zoom: rand(1.9, 2.5), dur: rand(6, 10), kicker: '', html: intro(r) });
    // An establishing wide shot now and then.
    if (clock > 20) {
      out.push({
        kind: 'wide', score: 0.9, pos: { x: world.width / 2, y: world.height / 2 }, zoom: fitZoom() / zf(), dur: rand(6, 8),
        kicker: '', html: `${world.creatures.length} lights in the dark${dot}${aliveSpecies()} species`,
      });
    }
    return out;
  }

  function aliveSpecies() { let n = 0; for (const s of world.species.values()) if (s.extinctTick == null && s.count > 0) n++; return n; }

  function nextShot() {
    const list = candidates();
    if (!list.length) { shot = null; return; }
    let best = null, bestScore = -1;
    const fam = (k) => (k === 'strike' ? 'hunt' : k);
    const kinds = recentKinds.map(fam);
    const lastKind = kinds[kinds.length - 1];
    for (const c of list) {
      let s = c.score * rand(0.75, 1.25);
      const k = keyOf(c);
      if (k != null && recentSubjects.includes(k)) s *= 0.12;
      if (shot && c.subjectId != null && c.subjectId === shot.subjectId) s *= 0.05;
      if (fam(c.kind) === lastKind) s *= 0.3;
      else if (kinds.includes(fam(c.kind))) s *= 0.6;
      if (s > bestScore) { bestScore = s; best = c; }
    }
    if (best.interest) { const i = interests.indexOf(best.interest); if (i >= 0) interests.splice(i, 1); }
    best.zoom = clamp(best.zoom * zf(), ZOOM_MIN, ZOOM_MAX);
    beginShot(best);
  }

  function cutToKiller(killerId, victim) {
    const k = findC(killerId);
    if (!k) return false;
    beginShot({
      kind: 'strike', subjectId: k.id, zoom: clamp(2.2 * zf(), ZOOM_MIN, ZOOM_MAX), dur: rand(6, 8), capDelay: 250,
      kicker: 'The strike',
      html: `<i>${speciesName(k.speciesId)}</i> claims ${victim ? `a <i>${speciesName(victim.speciesId)}</i>` : 'its prey'}`,
    }, { travel: 0.8 });
    return true;
  }

  // ---------- per-frame camera ----------
  function drive(dt) {
    const cam = renderer.camera;
    const s = shot;
    s.t += dt;
    const subj = s.subjectId != null ? findC(s.subjectId) : null;
    if (s.subjectId != null && !subj) { nextShot(); return; }
    const tgt = subj || s.pos;
    const u = clamp(s.t / s.travel, 0, 1);
    const e = smoother(u);
    if (u < 1) {
      cam.x = lerp(s.from.x, tgt.x, e);
      cam.y = lerp(s.from.y, tgt.y, e);
      cam.zoom = Math.exp(lerp(Math.log(s.from.zoom), Math.log(s.zoom), e) + s.hop * Math.sin(Math.PI * u));
    } else {
      // Hold: slow push-in (Ken Burns), and hand position tracking to the renderer for creatures.
      const push = 1 + 0.1 * smoother(clamp((s.t - s.travel) / Math.max(1, s.dur - s.travel), 0, 1));
      cam.zoom = clamp(s.zoom * push, ZOOM_MIN, ZOOM_MAX);
      if (subj) {
        if (!s.followed || renderer.following !== subj.id) { renderer.follow(subj.id); s.followed = true; }
      } else {
        const k = 1 - Math.exp(-dt * 1.5);
        cam.x = lerp(cam.x, tgt.x, k); cam.y = lerp(cam.y, tgt.y, k);
      }
    }
  }

  function observe(events, w, frameDt) {
    if (!enabled) return;
    const dt = clamp(Number(frameDt) || 0, 0, 0.1);
    if (w !== world) { world = w; shot = null; interests.length = 0; }
    if (!world) return;
    clock += dt; sinceCut += dt;

    let urgent = 0;
    let subjectDied = false, killerId = null, victim = null;
    if (events && events.length) {
      const subjId = shot?.subjectId;
      for (const ev of events) {
        switch (ev.type) {
          case 'speciation':
            interests.push({ kind: 'speciation', t: clock, id: ev.creatureId, name: ev.name, immigrant: !!ev.immigrant });
            urgent = Math.max(urgent, 2); break;
          case 'extinction':
            interests.push({ kind: 'extinction', t: clock, name: ev.name });
            urgent = Math.max(urgent, 2); break;
          case 'season':
            if (ev.name) {
              for (let i = interests.length - 1; i >= 0; i--) if (interests[i].kind === 'season') interests.splice(i, 1);
              interests.push({ kind: 'season', t: clock, name: ev.name, hue: ev.hue });
              urgent = Math.max(urgent, 2);
            }
            break;
          case 'bloom':
            interests.push({ kind: 'bloom', t: clock, x: ev.x, y: ev.y });
            urgent = Math.max(urgent, 1); break;
          case 'kill':
            if (subjId != null && ev.victimId === subjId) { killerId = ev.creatureId; victim = findC(subjId); }
            if (shot && shot.kind === 'hunt' && ev.creatureId === subjId && !shot.struck) {
              shot.struck = true;
              shot.dur = Math.min(shot.dur, shot.t + 3.5);
              caption('The hunt', `<i>${speciesName(ev.speciesId)}</i> strikes — and feeds`, 150);
            }
            break;
          case 'death':
            if (subjId != null && ev.creatureId === subjId) subjectDied = true;
            break;
        }
      }
      if (interests.length > 24) interests.splice(0, interests.length - 24);
    }

    if (subjectDied) {
      // One dramatic cut per chain — don't ricochet from killer to killer.
      if (killerId == null || shot.kind === 'strike' || !cutToKiller(killerId, victim)) nextShot();
    } else if (!shot) {
      nextShot();
    } else {
      const highInterest = shot.kind === 'speciation' || shot.kind === 'extinction' || shot.kind === 'strike' || shot.kind === 'season';
      if (shot.t >= shot.dur) nextShot();
      else if (!highInterest && ((urgent >= 2 && sinceCut > 3) || (urgent >= 1 && sinceCut > 5))) nextShot();
    }
    if (shot) drive(dt);
  }

  // ---------- interrupts ----------
  function onPointer(e) {
    const t = e.target;
    if ((canvas && (t === canvas || canvas.contains?.(t))) || (!canvas && t instanceof HTMLCanvasElement)) stop();
  }
  function onWheel() { stop(); }
  function onKey(e) {
    if (e.key === 'c' || e.key === 'C') return;
    if (e.ctrlKey || e.metaKey) return; // Ctrl/Cmd shortcuts (save/load) pass through
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    stop();
    // The key only exits cinema; don't also pause/deselect/etc.
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function start() {
    if (enabled) return;
    enabled = true;
    clock = 0; sinceCut = 0; shot = null; world = null;
    interests.length = 0; recentSubjects.length = 0; recentKinds.length = 0;
    root.style.display = '';
    void root.offsetWidth; // let the bars transition in
    root.classList.add('on');
    document.body.classList.add('ld-cinema-on');
    hintEl.classList.add('show');
    later(() => hintEl.classList.remove('show'), 3000);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('keydown', onKey, true);
  }

  function stop() {
    if (!enabled) return;
    enabled = false;
    shot = null;
    window.removeEventListener('pointerdown', onPointer, true);
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('keydown', onKey, true);
    for (const t of timers) clearTimeout(t);
    timers.clear();
    capTimer = capHide = null;
    root.classList.remove('on');
    capEl.classList.remove('show');
    hintEl.classList.remove('show');
    document.body.classList.remove('ld-cinema-on');
    later(() => { if (!enabled) root.style.display = 'none'; }, 1400);
    try { renderer.follow(null); } catch (_) { /* ignore */ }
    for (const cb of stopCbs) { try { cb(); } catch (err) { console.error(err); } }
  }

  return {
    get enabled() { return enabled; },
    start, stop,
    toggle() { if (enabled) stop(); else start(); },
    observe,
    onStop(cb) { if (typeof cb === 'function') stopCbs.push(cb); },
    /** Extra: current shot info for debugging/tests. */
    get shot() { return shot ? { kind: shot.kind, subjectId: shot.subjectId ?? null } : null; },
  };
}
