// API client and tiny DOM helpers shared by every page.
export const $ = (s, r = document) => r.querySelector(s);
export const state = { me: null };
export const n = x => Number(x).toLocaleString('en-US');
export const unit = x => n(x) + (x === 1 ? ' unit' : ' units');
export async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ms' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed.');
  return j;
}
export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(v => v != null && v !== false));
  return e;
}
export function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  e.append(...kids.flat().filter(v => v != null));
  return e;
}
let toastTimer;
export const say = text => { const s = $('#status'); s.textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => { s.textContent = '' }, 6000) };
export const isAdmin = () => state.me && state.me.role === 'admin';
export const mayPropose = t => state.me && (state.me.role === 'admin' || (state.me.role === 'manager' && state.me.facility_id === t.dst));
export const mayApprove = t => state.me && (state.me.role === 'admin' || (state.me.role === 'manager' && state.me.facility_id === t.src));
export const mayEdit = () => state.me && ['admin', 'manager'].includes(state.me.role);
