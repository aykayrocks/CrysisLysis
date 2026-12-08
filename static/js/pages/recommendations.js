import { el, api, n, say } from '../api.js';
import { badge, head, openDialog, icon } from '../ui.js';
import { forecastView, transferPlan, approveButton } from '../shared.js';

const TABS = [['all', 'All', null], ['stockout', 'Stockout alerts', 'stockout'], ['transfer', 'Redistribution', 'transfer'], ['procurement', 'Procurement', 'procurement'], ['expiry', 'Expiry', 'expiry']];
const sev = s => s === 'critical' ? badge('crit', 'Critical') : s === 'warning' ? badge('warn', 'Warning') : badge('ok', 'Recommended');
function recCard(it, reload) {
  const body = el('div', { class: 'rec-b', hidden: true }, ...[['What the issue is', it.issue], ['Affected', `${it.medicine} at ${it.facility}`], ['Why this was recommended', it.why], ['Suggested action', it.action], ['Expected effect', it.effect]].map(([h, t]) => el('div', {}, el('h4', {}, h), el('p', {}, t))),
    el('div', {}, el('h4', {}, 'Supporting data'), el('dl', { class: 'kv' }, ...Object.entries(it.data).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))]))));
  const tog = el('button', { class: 'btn ghost sm', type: 'button', 'aria-expanded': 'false', onclick: () => { body.hidden = !body.hidden; tog.setAttribute('aria-expanded', String(!body.hidden)); tog.textContent = body.hidden ? 'View details' : 'Hide details' } }, 'View details');
  const acts = [tog];
  if (it.transfer) acts.push(el('button', { class: 'btn ghost sm', type: 'button', onclick: () => openDialog('Review transfer plan', transferPlan(it.transfer), [approveButton(it.transfer, () => { document.getElementById('dlg').close(); reload() })]) }, 'Review plan'), approveButton(it.transfer, reload));
  if (it.category === 'stockout') acts.push(el('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { openDialog(`Forecast: ${it.medicine}`, forecastView(await api('GET', `/api/forecast?facility=${it.facility_id}&medicine=${it.medicine_id}`))) } catch (e) { say(e.message) } } }, 'View forecast'));
  return el('article', { class: 'rec' }, el('div', { class: 'rec-h' }, sev(it.severity), el('div', { class: 't' }, el('h3', {}, it.title), el('p', {}, it.issue))), body, el('div', { class: 'rec-a' }, ...acts));
}
export async function recommendations(root) {
  let cur = 'all'; const list = el('div'), tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Recommendation categories' });
  async function load() {
    const d = await api('GET', `/api/ai?category=${cur}&limit=${cur === 'all' ? 5 : 15}`), c = d.counts, cn = { all: c.stockout + c.transfer + c.procurement + c.expiry, ...c };
    tabs.replaceChildren(...TABS.map(([k, l]) => el('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(cur === k), onclick: () => { cur = k; load() } }, `${l} (${n(cn[k])})`)));
    list.replaceChildren(...(d.items.length ? d.items.map(it => recCard(it, load)) : [el('p', { class: 'infobox' }, 'No recommendations in this category.')]));
  }
  root.replaceChildren(head('AI Recommendations', 'Suggested actions ranked by urgency. Each one is calculated from current stock, consumption, expiry and supplier lead times, and each one explains itself. Nothing is executed until a person approves it.'), tabs, list);
  await load();
}
