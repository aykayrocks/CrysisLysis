import { el, api, n, unit, say, mayApprove } from '../api.js';
import { head, panel, sortable, badge } from '../ui.js';
import { networkMap, mapLegend } from '../charts.js';
import { transferPlan, approveButton, paged } from '../shared.js';

export async function redistribution(root) {
  const map = await api('GET', '/api/map'); let fac = null;
  const mapBox = el('div'), plan = el('div'), listBox = el('div'), info = el('div', { class: 'infobox' }, 'Select a facility on the map to see its transfers.');
  const reload = () => redistribution(root);
  const choose = (t, scroll) => { plan.replaceChildren(transferPlan(t), el('p', { class: 'rec-a', style: 'padding:.75rem 0 0' }, approveButton(t, reload))); if (scroll) plan.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) };
  const drawMap = () => mapBox.replaceChildren(networkMap({ facilities: map.facilities, links: map.links, selected: fac && fac.id, onSelect: f => { fac = f; info.replaceChildren(el('b', {}, f.name), ` has ${f.at_risk} predicted shortages and ${unit(f.surplus_units)} of surplus.`, ' ', el('button', { class: 'btn ghost sm', type: 'button', onclick: () => { fac = null; drawMap(); drawList() } }, 'Show all')); drawMap(); drawList() } }), mapLegend());
  const drawList = async () => listBox.replaceChildren(await paged(`/api/recommendations?section=transfers${fac ? '&facility=' + fac.id : ''}`, d => {
    if (d.items[0] && !plan.firstChild) choose(d.items[0]);
    return sortable('Recommended transfers', ['From', 'To', 'Medicine', 'Units', 'Transit (days)', 'Source expiry', ''], d.items.map(t => [t.src_name, t.dst_name, t.medicine_name, t.qty, t.transit_days, t.src_expiry, el('button', { class: 'btn ghost sm', type: 'button', onclick: () => choose(t, true) }, 'Review')])) }));
  const hist = await api('GET', '/api/transfers');
  const approvals = sortable('Transfer proposals and approvals', ['No.', 'From', 'To', 'Medicine', 'Units', 'Status', ''], hist.map(x => [x.id, x.src_name, x.dst_name, x.medicine_name, x.qty, x.status === 'executed' ? badge('ok', 'Executed') : badge('warn', 'Awaiting approval'),
    x.status === 'proposed' && mayApprove(x) ? el('button', { class: 'btn sm', type: 'button', onclick: async () => { if (!confirm(`Approve moving ${unit(x.qty)} of ${x.medicine_name} from ${x.src_name} to ${x.dst_name}?`)) return; try { await api('POST', `/api/transfers/${x.id}/approve`); say('Transfer approved. Stock counts updated.'); reload() } catch (e) { say(e.message) } } }, 'Approve') : '']));
  drawMap();
  root.replaceChildren(head('Redistribution', 'Match facilities that will run short with facilities holding surplus, and check every transfer against transit time, shelf life and safety stock before anyone approves it.'),
    el('div', { class: 'dash', style: 'padding:0' }, panel('Facility network', el('div', {}, mapBox, info), { cls: 's7' }), panel('Transfer proposal', plan, { cls: 's5' }),
      panel('Recommended transfers', listBox, { cls: 's12' }), panel('Approval workflow', approvals, { cls: 's12' })));
  await drawList();
}
