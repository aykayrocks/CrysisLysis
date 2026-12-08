// Reusable interface components.
import { el, svg, n, $ } from './api.js';
export const icon = (name, cls = '') => svg('svg', { class: 'ic ' + cls, 'aria-hidden': 'true' }, svg('use', { href: '#i-' + name }));
export const badge = (kind, text) => el('span', { class: 'badge b-' + kind }, icon(kind === 'crit' ? 'alert' : kind === 'warn' ? 'expiry' : 'check'), text);
export const reduced = () => document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const panel = (title, body, o = {}) => el('section', { class: 'panel rv ' + (o.cls || '') }, el('header', { class: 'ph' }, el('h2', {}, title), o.tag ? el('span', { class: 'tag' }, o.tag) : null, o.action), body);
export const head = (title, text) => el('div', { class: 'pagehead' }, el('h1', { tabindex: '-1' }, title), el('p', {}, text));
export function countUp(node, to, suffix = '') {
  if (reduced() || to < 2) { node.textContent = n(to) + suffix; return }
  const t0 = performance.now();
  const tick = t => { const k = Math.min(1, (t - t0) / 700); node.textContent = n(Math.round(to * (1 - Math.pow(1 - k, 3)))) + suffix; if (k < 1) requestAnimationFrame(tick) };
  requestAnimationFrame(tick);
}
export function metric(label, value, sub, tone = '', suffix = '') {
  const v = el('span', { class: 'mv' }, '0'); countUp(v, value, suffix);
  return el('div', { class: 'metric rv ' + tone }, el('span', { class: 'ml' }, label), v, el('span', { class: 'ms' }, sub));
}
export function sortable(caption, heads, rows) {
  if (!rows.length) return el('p', { class: 'infobox' }, 'Nothing matches the current filters.');
  let idx = -1, dir = 1; const tb = el('tbody');
  const txt = c => c instanceof Node ? c.textContent : String(c);
  const val = c => { const t = txt(c).replace(/,/g, ''), f = parseFloat(t); return /^-?\d/.test(t) && !isNaN(f) ? f : t.toLowerCase() };
  const draw = () => {
    const r = [...rows];
    if (idx >= 0) r.sort((a, b) => { const x = val(a[idx]), y = val(b[idx]); return (x > y ? 1 : x < y ? -1 : 0) * dir });
    tb.replaceChildren(...r.map(row => el('tr', {}, ...row.map((c, i) => el(i ? 'td' : 'th', i ? {} : { scope: 'row' }, c)))));
  };
  const ths = heads.map((h, i) => h === '' ? el('th', { scope: 'col' }, el('span', { class: 'sr' }, 'Actions'))
    : el('th', { scope: 'col', 'aria-sort': 'none' }, el('button', { class: 'sort', type: 'button', onclick: () => {
        dir = idx === i ? -dir : 1; idx = i; ths.forEach((t, j) => t.setAttribute('aria-sort', j === i ? (dir > 0 ? 'ascending' : 'descending') : 'none')); draw() } }, h)));
  draw();
  return el('div', { class: 'tw' }, el('table', {}, el('caption', { class: 'sr' }, caption), el('thead', {}, el('tr', {}, ...ths)), tb));
}
export const pager = (page, pages, go) => {
  const p = el('button', { class: 'btn ghost sm', type: 'button', onclick: () => go(page - 1) }, 'Previous'), x = el('button', { class: 'btn ghost sm', type: 'button', onclick: () => go(page + 1) }, 'Next');
  p.disabled = page <= 0; x.disabled = page + 1 >= pages;
  return el('div', { class: 'pager' }, p, el('span', {}, `Page ${page + 1}${pages > 1 ? ' of ' + pages : ''}`), x);
};
// Native <dialog> modal: focus is trapped and Escape closes it.
export function openDialog(title, body, actions = []) {
  const d = $('#dlg');
  d.replaceChildren(el('div', { class: 'dh' }, el('h2', { id: 'dlg-title' }, title), el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'))),
    el('div', { class: 'db' }, body, actions.length ? el('div', { class: 'rec-a', style: 'padding:0' }, ...actions) : null));
  if (!d.open) d.showModal();
  return d;
}
export const closeDialog = () => { const d = $('#dlg'); if (d.open) d.close() };
export function applyPrefs() {
  let p = {}; try { p = JSON.parse(localStorage.getItem('cl-prefs') || '{}') } catch {}
  const r = document.documentElement.dataset;
  r.motion = p.motion || ''; r.contrast = p.contrast || ''; r.text = p.text || ''; r.sb = p.sb || '';
  return p;
}
export function savePref(k, v) { let p = {}; try { p = JSON.parse(localStorage.getItem('cl-prefs') || '{}') } catch {} p[k] = v; try { localStorage.setItem('cl-prefs', JSON.stringify(p)) } catch {} applyPrefs() }
export function observeReveals(root) {
  const items = root.querySelectorAll('.rv');
  if (!('IntersectionObserver' in window) || reduced()) { items.forEach(x => x.classList.add('in')); return }
  const io = new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target) } }), { threshold: .05 });
  items.forEach(x => io.observe(x)); setTimeout(() => items.forEach(x => x.classList.add('in')), 2000);
}
