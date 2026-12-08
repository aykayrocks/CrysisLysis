// Components used by several pages: forecast view, transfer plan, approval flow, paged lists.
import { el, api, n, unit, say, mayApprove } from './api.js';
import { badge, icon, pager } from './ui.js';
import { lineChart } from './charts.js';
export const dateIn = d => { const x = new Date(); x.setDate(x.getDate() + Math.floor(d)); return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) };
export const status = (cover, lead) => cover < lead ? badge('crit', 'Critical') : cover < lead + 7 ? badge('warn', 'At risk') : badge('ok', 'Healthy');
export function forecastView(f) {
  const days = [...Array(31).keys()], marks = [{ at: Math.min(30, f.lead_days), text: `Supplier delivery (${f.lead_days} days)`, tone: 'amber' }];
  if (f.cover != null && f.cover <= 30) marks.push({ at: Math.round(f.cover), text: `Stockout ${dateIn(f.cover)}`, tone: 'red', row: 1 });
  const chart = lineChart({ labels: days.map(d => '+' + d + 'd'), series: [{ name: 'Projected stock', values: f.projected, cls: 's1' }, { name: 'Safety stock', values: days.map(() => f.safety), cls: 's2' }], marks, label: `Projected stock of ${f.medicine_name} at ${f.facility_name} over 30 days` });
  const rows = [['Current stock', unit(f.qty)], ['Projected use', f.rate + ' per day'], ['Predicted stockout', f.cover == null ? 'None expected' : f.cover > 30 ? 'After 30 days' : dateIn(f.cover)], ['Supplier lead time', f.lead_days + ' days'], ['Risk', f.cover == null ? badge('ok', 'Healthy') : status(f.cover, f.lead_days)]];
  return el('div', {}, chart, el('dl', { class: 'facts' }, ...rows.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])));
}
export function transferPlan(t) {
  const after = t.src_qty - t.qty, c0 = t.dst_qty / t.dst_rate, c1 = (t.dst_qty + t.qty) / t.dst_rate, shelf = t.src_days_exp - t.transit_days;
  const checks = [[`Arrives in ${t.transit_days} days, before a supplier could (${t.dst_lead} days)`, t.transit_days < t.dst_lead], [`${t.src_name} keeps ${unit(after)}, above its safety stock of ${n(t.src_safety)}`, after >= t.src_safety],
    [`${shelf} days of shelf life remain on arrival (minimum 14)`, shelf >= 14], [`${t.dst_name} needs the stock: ${c0.toFixed(1)} days of cover today`, c0 < t.dst_lead + 7]];
  const ok = checks.every(c => c[1]);
  return el('div', {}, el('div', { class: 'plan' },
    el('div', { class: 'fbox src' }, el('small', {}, 'Source (surplus)'), el('b', {}, t.src_name), el('span', { class: 'num' }, `${n(t.src_qty)} to ${n(after)} units`)),
    el('div', { class: 'arrow' }, el('span', {}, unit(t.qty), el('br'), icon('redistribution'), el('br'), `${t.km} km`)),
    el('div', { class: 'fbox dst' }, el('small', {}, 'Destination (shortage)'), el('b', {}, t.dst_name), el('span', { class: 'num' }, `${n(t.dst_qty)} to ${n(t.dst_qty + t.qty)} units`))),
    el('dl', { class: 'facts' }, ...[['Medicine', t.medicine_name], ['Cover after transfer', c1.toFixed(1) + ' days'], ['Source expiry', t.src_expiry], ['Feasibility', ok ? badge('ok', 'Feasible') : badge('crit', 'Not feasible')]].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
    el('ul', { class: 'checks' }, ...checks.map(([txt, pass]) => el('li', { class: pass ? '' : 'no' }, icon(pass ? 'check' : 'x'), txt))));
}
export async function approveTransfer(t, done) {
  if (!confirm(`Approve moving ${unit(t.qty)} of ${t.medicine_name} from ${t.src_name} to ${t.dst_name}? Stock counts at both facilities will change.`)) return;
  try {
    const have = (await api('GET', '/api/transfers')).find(x => x.src === t.src && x.dst === t.dst && x.medicine_name === t.medicine_name && x.status === 'proposed');
    const id = have ? have.id : (await api('POST', '/api/transfers', { src: t.src, dst: t.dst, medicine: t.medicine, qty: t.qty })).id;
    await api('POST', `/api/transfers/${id}/approve`); say('Transfer approved and recorded in the audit log. Stock counts updated.'); done && done();
  } catch (e) { say(e.message) }
}
export const approveButton = (t, done) => mayApprove(t)
  ? el('button', { class: 'btn sm', type: 'button', onclick: () => approveTransfer(t, done) }, 'Approve transfer')
  : el('button', { class: 'btn sm', type: 'button', disabled: true, title: 'Only an administrator or the supplying facility manager can approve transfers.' }, 'Sign in to approve');
// Fetches `path` page by page and draws each page with draw(data).
export function paged(path, draw) {
  const box = el('div');
  async function go(page) {
    const d = await api('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}`);
    box.replaceChildren(draw(d), pager(page, Math.max(1, Math.ceil(d.total / d.limit)), go));
  }
  return go(0).then(() => box);
}
