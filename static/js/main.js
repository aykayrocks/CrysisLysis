// Application shell: routing, sidebar, authentication dialog.
import { $, el, api, state, say } from './api.js';
import { applyPrefs, savePref, icon, openDialog, closeDialog, observeReveals } from './ui.js';
import { overview } from './pages/overview.js';
import { predictions } from './pages/predictions.js';
import { recommendations } from './pages/recommendations.js';
import { redistribution } from './pages/redistribution.js';
import { procurement, expiry, inventory } from './pages/lists.js';
import { reports } from './pages/reports.js';
import { settings } from './pages/settings.js';

document.documentElement.classList.add('js'); applyPrefs();
const routes = { overview: ['Overview', overview], predictions: ['Predictions', predictions], recommendations: ['AI Recommendations', recommendations], redistribution: ['Redistribution', redistribution],
  procurement: ['Procurement', procurement], expiry: ['Expiry', expiry], inventory: ['Inventory', inventory], reports: ['Reports', reports], settings: ['Settings', settings] };
const html = document.documentElement; let first = true, token = 0;

async function route() {
  const key = location.hash.replace(/^#\/?/, '').split('/')[0] || 'overview', [title, fn] = routes[key] || routes.overview, my = ++token;
  document.querySelectorAll('#nav a').forEach(a => a.getAttribute('href') === '#/' + (routes[key] ? key : 'overview') ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  document.title = title + ' | CrysisLysis'; setDrawer(false);
  const main = $('#main'), page = el('div', { class: 'page' }); main.setAttribute('aria-busy', 'true');
  if (!first) main.replaceChildren(el('div', { class: 'page' }, el('div', { class: 'skel' })));
  try { await fn(page) } catch (e) { page.replaceChildren(el('p', { class: 'err', role: 'alert' }, 'This page could not load: ' + e.message)) }
  if (my !== token) return;
  main.replaceChildren(page); main.removeAttribute('aria-busy'); observeReveals(page); window.scrollTo(0, 0);
  if (!first) { const h = page.querySelector('h1'); (h || main).focus({ preventScroll: true }) }
  first = false;
}
function setDrawer(open) { html.dataset.drawer = open ? 'open' : ''; $('#scrim').hidden = !open; $('#menu').setAttribute('aria-expanded', String(open)) }
$('#menu').onclick = () => setDrawer(html.dataset.drawer !== 'open'); $('#scrim').onclick = () => setDrawer(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape') setDrawer(false) });
$('#collapse').onclick = () => { const c = html.dataset.sb !== 'collapsed'; savePref('sb', c ? 'collapsed' : ''); $('#collapse').setAttribute('aria-expanded', String(!c)); $('#collapse').setAttribute('aria-label', c ? 'Expand sidebar' : 'Collapse sidebar') };

// ---- authentication ----
function renderAuth() {
  const m = state.me, box = $('#auth');
  if (m && !m.visitor) box.replaceChildren(el('div', { class: 'sb-user' }, el('b', {}, m.username), m.role), el('button', { type: 'button', onclick: signOut }, icon('login'), el('span', { class: 'sb-label' }, 'Sign out')));
  else box.replaceChildren(el('button', { type: 'button', onclick: () => authDialog('in') }, icon('login'), el('span', { class: 'sb-label' }, 'Sign In')), el('button', { type: 'button', onclick: () => authDialog('up') }, icon('signup'), el('span', { class: 'sb-label' }, 'Sign Up')));
}
function authDialog(mode) {
  const err = el('p', { class: 'err', role: 'alert' }), up = mode === 'up';
  const u = el('input', { id: 'au', name: 'username', type: 'text', autocomplete: 'username', required: true, maxlength: '32' }), p = el('input', { id: 'ap', name: 'password', type: 'password', autocomplete: up ? 'new-password' : 'current-password', required: true, minlength: up ? '10' : null });
  const form = el('form', { onsubmit: async e => { e.preventDefault(); err.textContent = '';
    try { state.me = await api('POST', up ? '/api/signup' : '/api/login', { username: u.value.trim(), password: p.value }); p.value = ''; closeDialog(); renderAuth(); say(up ? 'Account created. It has read-only access.' : `Signed in as ${state.me.username}.`); first = true; route() }
    catch (x) { err.textContent = x.message } } }, el('div', { class: 'filters', style: 'flex-direction:column;align-items:stretch' },
      el('div', {}, el('label', { for: 'au' }, up ? 'Choose a username (required)' : 'Username (required)'), u), el('div', {}, el('label', { for: 'ap' }, up ? 'Choose a password, at least 10 characters (required)' : 'Password (required)'), p)), err,
    el('div', { class: 'rec-a', style: 'padding:0' }, el('button', { class: 'btn', type: 'submit' }, up ? 'Create account' : 'Sign in'), el('button', { class: 'btn ghost', type: 'button', onclick: () => authDialog(up ? 'in' : 'up') }, up ? 'I have an account' : 'Create an account')),
    el('p', { style: 'color:var(--mute);font-size:.85rem' }, up ? 'New accounts are read-only. Facility manager and administrator accounts are issued by an operator.' : 'Demo accounts: admin, researcher, manager1, manager2. The password is printed in the terminal the first time the server starts.'));
  openDialog(up ? 'Create an account' : 'Sign in', form); u.focus();
}
async function signOut() { try { await api('POST', '/api/logout'); state.me = await api('GET', '/api/session'); renderAuth(); say('Signed out.'); first = true; route() } catch (e) { say(e.message) } }

window.addEventListener('hashchange', route);
window.addEventListener('error', e => { $('#main').replaceChildren(el('p', { class: 'err boot', role: 'alert' }, 'Script error: ' + e.message)) });
api('GET', '/api/session').then(me => { state.me = me; renderAuth(); return route() }).catch(e => $('#main').replaceChildren(el('p', { class: 'err boot', role: 'alert' }, 'Cannot reach the server: ' + e.message + '. Start it with python medsupply.py and open http://127.0.0.1:8000.')));
