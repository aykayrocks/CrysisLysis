import { el, api, n, unit, say, mayEdit } from '../api.js';
import { head, panel, metric, sortable, badge, pager } from '../ui.js';
import { barChart } from '../charts.js';
import { paged } from '../shared.js';

export async function procurement(root) {
  const d = await api('GET', '/api/recommendations?section=procurement&limit=25'), s = d.summary;
  const top = [...d.items].sort((a, b) => b.order_qty - a.order_qty).slice(0, 8);
  root.replaceChildren(head('Procurement', 'Order quantities after counting stock on hand, pending transfers and recommended transfers. Moving existing stock comes first, so only the remainder is purchased.'),
    el('div', { class: 'dash', style: 'padding:0' }, el('div', { class: 's4' }, metric('Units to order', s.procurement_units, 'after transfers')), el('div', { class: 's4' }, metric('Purchasing avoided', s.procurement_avoided_units, 'met from existing stock')),
      el('div', { class: 's4' }, metric('Lines needing an order', d.total, 'in this view', 'amber')),
      panel('Largest orders on this page', barChart({ labels: top.map(t => t.medicine_name.split(',')[0].slice(0, 9)), values: top.map(t => t.order_qty), label: 'Largest recommended order quantities' }), { cls: 's5' }),
      panel('Order recommendations', await paged('/api/recommendations?section=procurement', p => sortable('Procurement recommendations', ['Facility', 'Medicine', 'Expected demand', 'On hand', 'Incoming', 'Order', 'Urgency', 'Why'],
        p.items.map(x => [x.facility_name, x.medicine_name, x.demand, x.on_hand, x.covered_by_transfers + x.pending, x.order_qty, x.urgency === 'Critical' ? badge('crit', 'Critical') : badge('warn', 'High'), el('details', { class: 'x' }, el('summary', {}, 'Why'), el('p', {}, x.why))]))), { cls: 's7' })));
}
export async function expiry(root) {
  const d = await api('GET', '/api/recommendations?section=expiring&limit=1'), s = d.summary;
  root.replaceChildren(head('Expiry', 'Stock that current use will not finish before it expires. Each stock line holds one batch in this dataset, so batch-level detail equals the stock line.'),
    el('div', { class: 'dash', style: 'padding:0' }, el('div', { class: 's4' }, metric('Lines expiring within 60 days', s.expiring, 'with likely waste', 'amber')), el('div', { class: 's4' }, metric('Units at risk of waste', s.waste_units, 'beyond expected use', 'red')),
      el('div', { class: 's4' }, metric('Transfers that could help', s.transfers, 'also move surplus stock')),
      panel('Expiry timeline', barChart({ labels: ['Expired', '1-14 d', '15-30 d', '31-45 d', '46-60 d'], values: s.expiry_buckets, label: 'Stock lines by days until expiry' }), { cls: 's5' }),
      panel('Medicines approaching expiry', await paged('/api/recommendations?section=expiring', p => sortable('Expiry watch', ['Facility', 'Medicine', 'On hand', 'Expiry', 'Days left', 'Units at risk', 'Suggested action'],
        p.items.map(e => [e.facility_name, e.medicine_name, e.qty, e.expiry, e.days_left, e.at_risk_of_waste, e.action]))), { cls: 's7' })));
}
export async function inventory(root) {
  let q = ''; const box = el('div');
  async function go(page) {
    const r = await api('GET', `/api/inventory?page=${page}&q=${encodeURIComponent(q)}`), edit = mayEdit();
    const st = i => { const c = i.rate > 0 ? i.qty / i.rate : 999, d = (new Date(i.expiry) - Date.now()) / 864e5; return d < 60 ? badge('warn', 'Expiring') : c < 14 ? badge('crit', 'Low') : badge('ok', 'Adequate') };
    box.replaceChildren(sortable('Inventory', ['Facility', 'Medicine', 'Quantity', 'Daily use', 'Expiry', 'Status'].concat(edit ? ['Correct quantity'] : []),
      r.items.map(i => { const f = el('input', { type: 'number', min: '0', max: '1000000', step: '1', value: i.qty, 'aria-label': `New quantity for ${i.medicine_name} at ${i.facility_name}`, style: 'width:6.5rem' });
        return [i.facility_name, i.medicine_name, i.qty, i.rate.toFixed(1), i.expiry, st(i)].concat(edit ? [el('span', {}, f, ' ', el('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await api('PATCH', '/api/inventory/' + i.id, { qty: Number(f.value) }); say('Quantity saved and logged. Predictions will refresh.'); go(page) } catch (e) { say(e.message) } } }, 'Save'))] : []) })), pager(page, r.has_more ? page + 2 : page + 1, go));
  }
  root.replaceChildren(head('Inventory', 'Search stock across facilities. Medicine categories are not part of the synthetic data, so filtering is by name.' + (mayEdit() ? ' You can correct stock counts; every change is audited.' : ' Sign in as a facility manager or administrator to correct counts.')),
    el('form', { class: 'filters', onsubmit: e => { e.preventDefault(); q = e.target.q.value; go(0) } }, el('div', {}, el('label', { for: 'iq' }, 'Medicine name'), el('input', { id: 'iq', name: 'q', type: 'search', maxlength: '40' })), el('button', { class: 'btn', type: 'submit' }, 'Search')), box);
  await go(0);
}
