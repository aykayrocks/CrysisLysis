// Dependency-free SVG charts. Every chart has a data-table alternative.
import { el, svg, n } from './api.js';
const simpleTable = (heads, rows) => el('div', { class: 'tw' }, el('table', {}, el('thead', {}, el('tr', {}, ...heads.map(h => el('th', { scope: 'col' }, h)))), el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map((c, i) => el(i ? 'td' : 'th', i ? {} : { scope: 'row' }, String(c))))))));
export function lineChart({ labels, series, marks = [], label, fmt = v => n(Math.round(v)) }) {
  const W = 680, H = 270, L = 46, R = 14, T = 14, B = 30, N = labels.length;
  const max = Math.max(1, ...series.flatMap(s => s.values)) * 1.1, X = i => L + (W - L - R) * i / Math.max(1, N - 1), Y = v => T + (H - T - B) * (1 - v / max);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label + '. Use the left and right arrow keys to read values.', tabindex: '0' });
  for (let k = 0; k <= 4; k++) { const y = T + (H - T - B) * k / 4; s.append(svg('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'grid' }), svg('text', { x: L - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, n(Math.round(max * (1 - k / 4))))) }
  labels.forEach((l, i) => { if (i % Math.ceil(N / 7) === 0) s.append(svg('text', { x: X(i), y: H - 8, class: 'axis', 'text-anchor': 'middle' }, l)) });
  marks.forEach(m => { const x = X(m.at); s.append(svg('line', { x1: x, x2: x, y1: T, y2: H - B, class: 'mark ' + (m.tone || '') }), svg('text', { x: x > W - 150 ? x - 4 : x + 4, y: T + 12 + (m.row || 0) * 14, class: 'marklabel ' + (m.tone || ''), 'text-anchor': x > W - 150 ? 'end' : 'start' }, m.text)) });
  series.forEach(se => s.append(svg('path', { d: se.values.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(''), class: 'line ' + (se.cls || ''), pathLength: '1' })));
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, x1: 0, x2: 0, visibility: 'hidden' }); s.append(cross);
  const tip = el('div', { class: 'tip', hidden: true }); let cur = 0;
  const show = i => { cur = Math.max(0, Math.min(N - 1, i)); cross.setAttribute('x1', X(cur)); cross.setAttribute('x2', X(cur)); cross.setAttribute('visibility', 'visible'); tip.hidden = false;
    tip.replaceChildren(el('b', {}, labels[cur]), ...series.map(se => el('div', {}, el('span', { class: 'dot ' + (se.cls || '') }), `${se.name}: ${fmt(se.values[cur])}`))); tip.style.left = Math.min(85, Math.max(8, 100 * X(cur) / W)) + '%' };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true };
  s.addEventListener('pointermove', e => { const r = s.getBoundingClientRect(); show(Math.round(((e.clientX - r.left) / r.width * W - L) / (W - L - R) * (N - 1))) });
  s.addEventListener('pointerleave', hide); s.addEventListener('blur', hide); s.addEventListener('focus', () => show(cur));
  s.addEventListener('keydown', e => { if (e.key === 'ArrowRight') { e.preventDefault(); show(cur + 1) } else if (e.key === 'ArrowLeft') { e.preventDefault(); show(cur - 1) } else if (e.key === 'Escape') hide() });
  return el('div', { class: 'chartwrap' }, s, tip, el('details', { class: 'dt' }, el('summary', {}, 'View chart data as a table'), simpleTable(['Day', ...series.map(x => x.name)], labels.map((l, i) => [l, ...series.map(x => fmt(x.values[i]))]))));
}
export function barChart({ labels, values, label }) {
  const W = 640, H = 220, L = 40, B = 34, T = 16, max = Math.max(1, ...values) * 1.15, bw = (W - L - 8) / values.length;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart bars', role: 'img', 'aria-label': label });
  for (let k = 0; k <= 3; k++) { const y = T + (H - T - B) * k / 3; s.append(svg('line', { x1: L, x2: W - 8, y1: y, y2: y, class: 'grid', stroke: 'var(--line)' }), svg('text', { x: L - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, n(Math.round(max * (1 - k / 3))))) }
  values.forEach((v, i) => { const h = (H - T - B) * v / max, x = L + i * bw + bw * .15;
    s.append(svg('rect', { x, y: H - B - h, width: bw * .7, height: Math.max(h, 1), rx: 3 }, svg('title', {}, `${labels[i]}: ${n(v)}`)), svg('text', { x: x + bw * .35, y: H - B - h - 5, class: 'val', 'text-anchor': 'middle' }, n(v)), svg('text', { x: x + bw * .35, y: H - 12, class: 'axis', 'text-anchor': 'middle' }, labels[i])) });
  return el('div', { class: 'chartwrap' }, s, el('details', { class: 'dt' }, el('summary', {}, 'View chart data as a table'), simpleTable(['Category', 'Value'], labels.map((l, i) => [l, n(values[i])]))));
}
export function networkMap({ facilities, links, selected, onSelect, decor }) {
  const W = 680, H = 440, P = 18, xs = facilities.map(f => f.x), ys = facilities.map(f => f.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pos = new Map(facilities.map(f => [f.id, [P + (W - 2 * P) * (f.x - x0) / ((x1 - x0) || 1), P + (H - 2 * P) * (f.y - y0) / ((y1 - y0) || 1)]]));
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'map', role: decor ? 'presentation' : 'group', 'aria-label': decor ? null : 'Facility network. Red filled dots are facilities with predicted shortages, green rings have surplus stock, dashed lines are recommended transfers.' });
  if (decor) s.setAttribute('aria-hidden', 'true');
  links.forEach(l => { const a = pos.get(l.src), b = pos.get(l.dst); if (!a || !b) return; s.append(svg('path', { d: `M${a[0]} ${a[1]}Q${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 - Math.hypot(a[0] - b[0], a[1] - b[1]) * .2} ${b[0]} ${b[1]}`, class: 'link' })) });
  [...facilities].sort((a, b) => (a.at_risk || a.surplus_units ? 1 : 0) - (b.at_risk || b.surplus_units ? 1 : 0)).forEach(f => {
    const [x, y] = pos.get(f.id), kind = f.at_risk ? 'short' : f.surplus_units ? 'surplus' : 'ok';
    const c = svg('circle', { cx: x, cy: y, r: kind === 'ok' ? 2.6 : 6, class: `node ${kind}${selected === f.id ? ' sel' : ''}` });
    if (!decor && kind !== 'ok') {
      const txt = `${f.name}: ${f.at_risk} predicted shortages, ${n(f.surplus_units)} surplus units`;
      c.setAttribute('tabindex', '0'); c.setAttribute('role', 'button'); c.setAttribute('aria-label', txt); c.append(svg('title', {}, txt));
      c.addEventListener('click', () => onSelect && onSelect(f)); c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect && onSelect(f) } });
    }
    s.append(c);
  });
  return s;
}
export const mapLegend = () => el('div', { class: 'legend' }, el('span', {}, el('i', { class: 'i-short' }), 'Predicted shortage'), el('span', {}, el('i', { class: 'i-surplus' }), 'Surplus available'), el('span', {}, el('i', { class: 'i-ok' }), 'Adequate'), el('span', {}, '- - - Recommended transfer'));
