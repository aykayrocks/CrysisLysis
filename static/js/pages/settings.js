import { el, state } from '../api.js';
import { head, panel, applyPrefs, savePref } from '../ui.js';

const ROLES = { admin: 'Administrator: view everything, correct stock, propose and approve transfers.', manager: 'Facility manager: view and correct stock for the assigned facility, propose transfers into it and approve transfers out of it.', researcher: 'Researcher: read-only access to the synthetic network. Cannot change stock or approve transfers.' };
export async function settings(root) {
  const m = state.me, p = applyPrefs();
  const sel = (id, label, key, opts) => el('div', {}, el('label', { for: id }, label), el('select', { id, onchange: e => { savePref(key, e.target.value) } }, ...opts.map(([v, t]) => el('option', { value: v, selected: (p[key] || '') === v }, t))));
  root.replaceChildren(head('Settings', 'Preferences are stored in this browser only. The interface also follows your operating system\'s reduced-motion and contrast settings.'),
    el('div', { class: 'dash', style: 'padding:0' },
      panel('Accessibility and display', el('div', { class: 'filters', style: 'flex-direction:column;align-items:stretch' },
        sel('s-motion', 'Motion', 'motion', [['', 'Follow system setting'], ['reduce', 'Reduce motion']]), sel('s-text', 'Text size', 'text', [['', 'Standard'], ['large', 'Large (112%)'], ['xlarge', 'Extra large (125%)']]),
        sel('s-con', 'Contrast', 'contrast', [['', 'Standard'], ['high', 'High contrast']]), sel('s-sb', 'Sidebar', 'sb', [['', 'Expanded'], ['collapsed', 'Collapsed']])), { cls: 's6' }),
      panel('Profile and role', el('div', {}, el('dl', { class: 'kv' }, el('dt', {}, 'Signed in as'), el('dd', {}, m.visitor ? 'Public visitor' : m.username), el('dt', {}, 'Role'), el('dd', {}, m.role), el('dt', {}, 'Facility'), el('dd', {}, m.facility_id ? '#' + m.facility_id : 'All (synthetic network)')),
        el('p', { style: 'color:var(--mute)' }, ROLES[m.role]), el('p', { style: 'color:var(--mute)' }, 'Permissions are enforced by the server, not by this page. Sign in from the bottom of the sidebar to use a different account. Self-service sign-up creates read-only accounts only; administrator and manager accounts are created by an operator.')), { cls: 's6' })));
}
