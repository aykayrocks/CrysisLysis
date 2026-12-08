import { el, api, n, unit } from '../api.js';
import { badge, head, panel } from '../ui.js';
import { barChart } from '../charts.js';
import { forecastView, status, dateIn } from '../shared.js';

export async function predictions(root) {
  let q = '', st = 'all', sort = 'cover', page = 0, items = [], selected = null;
  const list = el('div', { class: 'picklist' }), detail = el('div'), pg = el('div', { class: 'pager' });
  const view = () => {
    let v = items.filter(r => st === 'all' || (st === 'critical' ? r.cover_days < r.lead_days : r.cover_days >= r.lead_days));
    v.sort((a, b) => sort === 'lead' ? b.lead_days - a.lead_days : sort === 'qty' ? a.qty - b.qty : a.cover_days - b.cover_days);
    list.replaceChildren(...(v.length ? v.map(r => el('button', { class: 'pick', type: 'button', 'aria-pressed': String(selected === r), onclick: () => select(r) },
      el('span', {}, r.medicine_name, el('small', {}, r.facility_name)), el('span', {}, status(r.cover_days, r.lead_days)))) : [el('p', { class: 'infobox' }, 'No stock lines match these filters.')]));
  };
  async function select(r) {
    selected = r; view(); detail.replaceChildren(el('div', { class: 'skel' }));
    const f = await api('GET', `/api/forecast?facility=${r.facility}&medicine=${r.medicine}`);
    const maxm = Math.max(f.lead_days + 7, r.cover_days, 1);
    detail.replaceChildren(panel(`${r.medicine_name} at ${r.facility_name}`, el('div', {}, forecastView(f),
      el('h3', { style: 'margin:1.25rem 0 .4rem;font-size:.95rem' }, 'Cover compared with supplier lead time'),
      el('label', {}, `Days of cover: ${r.cover_days}`), el('div', { class: 'meter ' + (r.cover_days < r.lead_days ? 'red' : '') }, el('i', { style: `width:${Math.min(100, 100 * r.cover_days / maxm)}%` })),
      el('label', {}, `Supplier lead time: ${r.lead_days} days`), el('div', { class: 'meter' }, el('i', { style: `width:${100 * r.lead_days / maxm}%` })),
      el('h3', { style: 'margin:1rem 0 .4rem;font-size:.95rem' }, 'Weekly consumption, last 12 weeks'), barChart({ labels: f.history.map((_, i) => 'W' + (i - 11)), values: f.history, label: 'Weekly consumption for the last 12 weeks' }),
      el('p', {}, el('b', {}, 'Why: '), r.explanation), el('p', {}, el('b', {}, 'Suggested: '), r.action),
      el('details', { class: 'x' }, el('summary', {}, 'How predictions are made'), el('p', {}, 'Daily use is the mean of the last 8 weeks of consumption. Projected stock falls by that rate each day. A shortage is flagged when days of cover is below the supplier lead time plus 7 days, and critical when it is below the lead time alone. The forecast does not model seasonality.')))));
  }
  async function load(p) {
    page = p; const d = await api('GET', `/api/recommendations?section=risks&page=${p}&q=${encodeURIComponent(q)}`); items = d.items; const pages = Math.max(1, Math.ceil(d.total / d.limit));
    pg.replaceChildren(el('button', { class: 'btn ghost sm', type: 'button', disabled: p <= 0, onclick: () => load(p - 1) }, 'Previous'), el('span', {}, `Page ${p + 1} of ${pages}, ${n(d.total)} shortages`), el('button', { class: 'btn ghost sm', type: 'button', disabled: p + 1 >= pages, onclick: () => load(p + 1) }, 'Next'));
    selected = items[0] || null; view(); if (selected) select(selected); else detail.replaceChildren(el('p', { class: 'infobox' }, 'Nothing to forecast for this search.'));
  }
  const fl = el('form', { class: 'filters', onsubmit: e => { e.preventDefault(); q = e.target.q.value; load(0) } },
    el('div', {}, el('label', { for: 'pq' }, 'Medicine or facility'), el('input', { id: 'pq', name: 'q', type: 'search', maxlength: '40' })),
    el('div', {}, el('label', { for: 'ps' }, 'Risk'), el('select', { id: 'ps', onchange: e => { st = e.target.value; view() } }, el('option', { value: 'all' }, 'All'), el('option', { value: 'critical' }, 'Critical'), el('option', { value: 'risk' }, 'At risk'))),
    el('div', {}, el('label', { for: 'po' }, 'Sort by'), el('select', { id: 'po', onchange: e => { sort = e.target.value; view() } }, el('option', { value: 'cover' }, 'Soonest stockout'), el('option', { value: 'lead' }, 'Longest lead time'), el('option', { value: 'qty' }, 'Lowest stock'))),
    el('button', { class: 'btn', type: 'submit' }, 'Search'));
  root.replaceChildren(head('Predictions', 'Projected stock for every line predicted to run short. Pick a stock line to inspect its forecast, consumption trend and the reason it was flagged.'), fl, el('div', { class: 'split' }, el('div', {}, list, pg), detail));
  await load(0);
}
