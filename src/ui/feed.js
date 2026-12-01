// Event feed: a short, self-fading stream of notable happenings.

import { el, iconEl } from './dom.js';

const LIFETIME = 11000; // ms visible before removal (fade is CSS, last ~1.4s)
const MAX_VISIBLE = 6;

export function createFeed() {
  const node = el('div', { class: 'feed', 'aria-live': 'polite', 'aria-label': 'Event feed' });

  /**
   * parts: array of strings or { em: 'Species name' } (rendered italic).
   * kind: 'speciation' | 'extinction' | 'milestone' | 'bloom' | 'season' | 'info'
   */
  function push({ kind = 'info', hue = 190, parts = [], iconName }) {
    const ico = el('span', { class: 'feed-ico' }, iconEl(iconName || ICONS[kind] || 'spark'));
    const text = el('span', { class: 'feed-text' });
    for (const p of parts) {
      if (typeof p === 'string') text.append(p);
      else if (p && p.em) text.append(el('em', { text: p.em }));
    }
    const item = el('div', { class: `feed-item k-${kind}` }, ico, text);
    item.style.setProperty('--h', String(hue));
    item.style.setProperty('--life', `${LIFETIME}ms`);
    node.append(item);
    const items = node.children;
    while (items.length > MAX_VISIBLE) items[0].remove();
    setTimeout(() => item.remove(), LIFETIME);
  }

  return { node, push, clear() { node.replaceChildren(); } };
}

const ICONS = { speciation: 'split', extinction: 'dagger', milestone: 'spark', bloom: 'bloom', season: 'season', info: 'wave', power: 'bolt' };
