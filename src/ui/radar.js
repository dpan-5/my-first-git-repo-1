// Tiny hexagonal trait radar. values/ref are arrays of 0..1, one per axis.

export function drawRadar(canvas, { values, ref, labels, hue, dim = false }) {
  const r = canvas.getBoundingClientRect();
  if (!r.width) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = r.width, h = r.height;
  ctx.clearRect(0, 0, w, h);

  const n = labels.length;
  const cx = w / 2, cy = h / 2 + 1;
  const R = Math.min(w, h) / 2 - 24;
  const ang = (i) => -Math.PI / 2 + (i * Math.PI * 2) / n;
  const pt = (i, v) => [cx + Math.cos(ang(i)) * R * v, cy + Math.sin(ang(i)) * R * v];

  // rings
  ctx.lineWidth = 1;
  for (const ring of [0.33, 0.66, 1]) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const [x, y] = pt(i, ring); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath();
    ctx.strokeStyle = (ring === 1 ? '#2A3A47' : '#1F2C37');
    ctx.stroke();
  }
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i, 1);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y);
    ctx.strokeStyle = '#1F2C37'; ctx.stroke();
  }

  const poly = (vals) => {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const v = Math.max(0.04, Math.min(1, vals[i] || 0));
      const [x, y] = pt(i, v);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  };

  if (ref) {
    poly(ref);
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = 'rgba(205, 213, 216, 0.35)';
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const sat = dim ? 8 : 75;
  poly(values);
  ctx.fillStyle = `hsla(${hue}, ${sat}%, 60%, 0.28)`;
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue}, ${sat}%, 66%, 0.95)`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i, Math.max(0.04, Math.min(1, values[i] || 0)));
    ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${hue}, ${sat}%, 75%)`; ctx.fill();
  }

  ctx.font = '11px "IBM Plex Sans Condensed", system-ui, sans-serif';
  ctx.fillStyle = '#84929A';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const a = ang(i);
    const x = cx + Math.cos(a) * (R + 9), y = cy + Math.sin(a) * (R + 8);
    ctx.textAlign = Math.abs(Math.cos(a)) < 0.2 ? 'center' : Math.cos(a) > 0 ? 'left' : 'right';
    ctx.fillText(labels[i], x + (Math.cos(a) > 0.2 ? -4 : Math.cos(a) < -0.2 ? 4 : 0), y);
  }
}
