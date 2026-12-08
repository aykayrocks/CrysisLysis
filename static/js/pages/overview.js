import { el, api, n, unit, $ } from '../api.js';
import { icon, badge, panel, metric, sortable, openDialog, reduced } from '../ui.js';
import { networkMap, mapLegend } from '../charts.js';
import { aurora } from '../aurora.js';
import { forecastView, transferPlan, approveButton, status } from '../shared.js';

export async function overview(root) {
  const [rk, map, ai, ex, tr] = await Promise.all(['/api/recommendations?section=risks&limit=25', '/api/map', '/api/ai?limit=3', '/api/recommendations?section=expiring&limit=6', '/api/recommendations?section=transfers&limit=1'].map(p => api('GET', p)));
  const s = rk.summary, first = rk.items[0];
  const scrollTo = () => { const d = $('#dashboard'); d.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' }); d.focus({ preventScroll: true }) };
  const how = () => openDialog('How CrysisLysis works', el('ol', { class: 'mini' },
    ...[['Predict', `${n(s.at_risk)} stock lines are predicted to run out before a supplier could deliver.`], ['Find surplus', `${n(s.transfers)} transfers could be filled from facilities holding more than they need.`],
      ['Check constraints', 'Each transfer must arrive in time, keep shelf life and leave the source above its safety stock.'], ['Recommend', `${unit(s.units_moved)} could be redistributed, and ${unit(s.procurement_units)} still need ordering.`],
      ['Approve', 'A person reviews and approves every transfer. The system never moves stock on its own.']].map(([a, b], i) => el('li', {}, el('b', { class: 'num' }, String(i + 1)), el('div', {}, el('b', {}, a), el('p', {}, b))))));
  const linked = new Set(map.links.flatMap(l => [l.src, l.dst]));   // hero shows the transfer network only, plus a sample of other facilities
  const heroF = map.facilities.filter(f => linked.has(f.id) || f.id % 7 === 0).map(f => linked.has(f.id) ? f : { ...f, at_risk: 0, surplus_units: 0 });
  const hero = el('section', { class: 'hero', 'aria-labelledby': 'hero-h' },
    el('div', {}, el('p', { class: 'eyebrow' }, 'Medicine supply intelligence'), el('h1', { id: 'hero-h' }, 'Prevent medicine shortages before they happen.'),
      el('p', { class: 'lead' }, 'Predict supply risks, uncover surplus inventory and intelligently redistribute essential medicines across healthcare facilities.'),
      el('div', { class: 'cta' }, el('button', { class: 'btn', type: 'button', onclick: scrollTo }, 'Explore dashboard'), el('button', { class: 'btn ghost', type: 'button', onclick: how }, 'See how it works')),
      el('p', { class: 'fine' }, `Live demonstration on synthetic data: ${n(map.facilities.length)} facilities and ${n(s.items_tracked)} stock lines.`)),
    el('div', { class: 'hero-vis' }, networkMap({ facilities: heroF, links: map.links, decor: true })),
    el('a', { class: 'scrollcue', href: '#dashboard', onclick: e => { e.preventDefault(); scrollTo() } }, 'Scroll to the dashboard', icon('chevdown')));

  // Forecast panel with medicine selector
  const fbox = el('div'); const sel = el('select', { id: 'fsel', 'aria-label': 'Choose a stock line to forecast' }, ...rk.items.map((r, i) => el('option', { value: i }, `${r.medicine_name} at ${r.facility_name}`)));
  const loadF = async i => { const r = rk.items[i]; if (!r) { fbox.replaceChildren(el('p', { class: 'infobox' }, 'No predicted shortages right now.')); return } fbox.replaceChildren(forecastView(await api('GET', `/api/forecast?facility=${r.facility}&medicine=${r.medicine}`))) };
  sel.onchange = () => loadF(sel.value); const best = rk.items.reduce((b, r, i) => r.qty > (rk.items[b] || { qty: -1 }).qty ? i : b, 0); sel.value = best; await loadF(best);

  const recItems = ai.items.slice(0, 3), counts = ai.counts;
  const aiPanel = panel('AI recommendations', el('div', {}, el('ul', { class: 'mini' }, ...['stockout', 'transfer', 'procurement', 'expiry'].map((c, k, a) => ai.items.filter(i => i.category === c)[a.slice(0, k).filter(x => x === c).length]).filter(Boolean).map(it => el('li', {}, it.severity === 'critical' ? badge('crit', 'Critical') : it.severity === 'warning' ? badge('warn', 'Warning') : badge('ok', 'Action'),
      el('div', {}, el('p', {}, el('b', {}, it.title)), el('small', {}, it.effect))))),
    el('p', {}, el('a', { class: 'btn sm', href: '#/recommendations' }, `Open all ${n(counts.stockout + counts.transfer + counts.procurement + counts.expiry)} recommendations`))), { cls: 's4' });

  const info = el('div', { class: 'infobox' }, 'Select a red or green facility to inspect it.');
  const mapBox = el('div'); const drawMap = sel_ => { mapBox.replaceChildren(networkMap({ facilities: map.facilities, links: map.links, selected: sel_ && sel_.id, onSelect: f => { info.replaceChildren(el('b', {}, f.name), el('br'), `${f.at_risk} predicted shortages. ${unit(f.surplus_units)} available as surplus for transfers.`); drawMap(f) } }), mapLegend()) }; drawMap();

  const tInfo = tr.items[0] ? el('div', {}, transferPlan(tr.items[0]), el('p', { class: 'rec-a', style: 'padding:.75rem 0 0' }, approveButton(tr.items[0], () => location.reload()), el('a', { class: 'btn ghost sm', href: '#/redistribution' }, 'All transfers'))) : el('p', { class: 'infobox' }, 'No feasible transfers right now.');
  const exRows = ex.items.map(e => [e.medicine_name, e.facility_name, unit(e.qty), e.expiry, e.days_left <= 14 ? badge('crit', e.days_left <= 0 ? 'Expired' : e.days_left + ' days') : badge('warn', e.days_left + ' days')]);
  const share = Math.round(100 * s.procurement_avoided_units / Math.max(1, s.procurement_avoided_units + s.procurement_units));
  const f1 = el('span', { class: 'mv' }, '...');
  api('GET', '/api/evaluation').then(e => { f1.textContent = e.stockout.f1 }).catch(() => { f1.textContent = 'n/a' });

  const dash = el('div', { class: 'dash', id: 'dashboard', tabindex: '-1', 'aria-label': 'Dashboard' },
    el('div', { class: 's3' }, metric('Stock lines tracked', s.items_tracked, 'across all facilities')), el('div', { class: 's3' }, metric('Predicted shortages', s.at_risk, `${(100 * s.at_risk / s.items_tracked).toFixed(1)}% of stock lines`, 'red')),
    el('div', { class: 's3' }, metric('Approaching expiry', s.expiring, `${unit(s.waste_units)} at risk of waste`, 'amber')), el('div', { class: 's3' }, metric('Redistribution opportunities', s.transfers, `${unit(s.units_moved)} movable`)),
    panel('Predictive stockout forecast', el('div', {}, el('div', { class: 'filters' }, el('div', {}, el('label', { for: 'fsel' }, 'Stock line'), sel)), fbox), { cls: 's8', action: el('a', { href: '#/predictions' }, 'Open predictions') }), aiPanel,
    panel('Facility inventory overview', el('div', {}, mapBox, info), { cls: 's7' }), panel('Smart redistribution plan', tInfo, { cls: 's5' }),
    panel('Inventory and expiry analysis', el('div', {}, sortable('Stock approaching expiry', ['Medicine', 'Facility', 'Stock', 'Earliest expiry', 'Status'], exRows), el('p', {}, el('a', { href: '#/expiry' }, 'Open expiry'), ' or ', el('a', { href: '#/inventory' }, 'open full inventory'))), { cls: 's7' }),
    panel('Expected impact', el('div', {}, el('dl', { class: 'kv' }, el('dt', {}, 'Purchasing avoided'), el('dd', {}, share + '%'), el('dt', {}, 'Waste identified'), el('dd', {}, unit(s.waste_units)), el('dt', {}, 'Feasible transfers'), el('dd', {}, n(s.transfers)), el('dt', {}, 'Stockout detection F1'), el('dd', {}, f1)),
      el('p', { class: 'ms', style: 'color:var(--mute);margin-top:.75rem' }, 'Simulated results on synthetic data. They are not real-world outcomes. ', el('a', { href: '#/reports' }, 'Method and exports'))), { cls: 's5', tag: 'Simulated' }));
  aurora(hero);
  root.replaceChildren(hero, dash);
}
