import { el, api, n, unit } from '../api.js';
import { head, panel, icon } from '../ui.js';

export async function reports(root) {
  const [d, ev] = await Promise.all([api('GET', '/api/recommendations'), api('GET', '/api/evaluation')]), s = d.summary, st = ev.stockout;
  const R = [['stockout', 'Stockout predictions', `${n(s.at_risk)} predicted shortages with explanations and suggested actions.`], ['redistribution', 'Redistribution', `${n(s.transfers)} feasible transfers (${unit(s.units_moved)}).`],
    ['expiry', 'Expiry and wastage', `${n(s.expiring)} lines, ${unit(s.waste_units)} at risk of waste.`], ['procurement', 'Procurement', `${unit(s.procurement_units)} to order after transfers.`], ['evaluation', 'Forecast accuracy and impact', 'Hold-out forecast error and stockout detection scores.']];
  root.replaceChildren(head('Reports', 'Export the platform\'s calculations as CSV files. Exports are recorded in the audit log. Figures come from synthetic data and are simulated, not real-world outcomes.'),
    el('div', { class: 'reports' }, ...R.map(([k, t, desc]) => panel(t, el('div', {}, el('p', { style: 'color:var(--mute);margin-top:0' }, desc), el('a', { class: 'btn sm', href: `/api/report?kind=${k}`, download: '' }, icon('download'), 'Download CSV')))),
      panel('System performance and impact', el('dl', { class: 'kv' }, el('dt', {}, 'Forecast error (MAE)'), el('dd', {}, `${ev.mae} units per week`), el('dt', {}, 'Last-week baseline'), el('dd', {}, `${ev.naive_mae} units per week`), el('dt', {}, 'Stockout precision'), el('dd', {}, st.precision), el('dt', {}, 'Stockout recall'), el('dd', {}, st.recall), el('dt', {}, 'Stockout F1'), el('dd', {}, st.f1)), { tag: 'Simulated' })),
    el('p', { class: 'infobox', style: 'margin-top:1rem' }, ev.assumptions));
}
