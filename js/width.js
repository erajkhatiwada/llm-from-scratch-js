// The Width menu in the header: how wide chapter pages are. Standard is the
// default. index.html applies a saved choice before the page paints, and the
// CSS does the rest (see --column in css/style.css); charts follow on their own.
// The overview has its own layout, so the menu hides there.
import { h } from './lib/dom.js';
import { icon, announce } from './lib/ui.js';

export const WIDTHS = [
  ['narrow', 'Narrow', '720px · shortest lines, easiest to read'],
  ['standard', 'Standard', '840px · the default'],
  ['wide', 'Wide', '1040px · more room for labs and charts'],
];

function current() {
  return document.documentElement.dataset.column || 'standard';
}

function apply(value) {
  if (value === 'standard') delete document.documentElement.dataset.column;
  else document.documentElement.dataset.column = value;
  try {
    if (value === 'standard') localStorage.removeItem('column');
    else localStorage.setItem('column', value);
  } catch {
    // storage is switched off: the choice lasts until the page closes
  }
}

export function installWidthControl(root) {
  try {
    // a choice this menu no longer offers (an old "full", say) means Standard: forget it
    const saved = localStorage.getItem('column');
    if (saved && !WIDTHS.some(([v]) => v === saved)) localStorage.removeItem('column');
  } catch {
    // storage is switched off: nothing was saved
  }
  const nameOf = (value) => WIDTHS.find(([v]) => v === value)[1];
  const button = h('button', {
    type: 'button',
    class: 'icon-button width-button',
    'aria-expanded': 'false',
    'aria-controls': 'width-panel',
  }, icon('width'), h('span', { class: 'width-label' }, 'Width'));
  const options = WIDTHS.map(([value, name, hint]) => h('label', { class: 'width-option' },
    h('input', { type: 'radio', name: 'page-width', value, checked: value === current() }),
    h('span', {}, h('b', {}, name), h('small', {}, hint))));
  const panel = h('div', { id: 'width-panel', class: 'width-panel', hidden: true },
    h('fieldset', {},
      h('legend', {}, 'Page width'),
      ...options),
    h('p', { class: 'muted small' }, 'On a small screen, chapters always use the full width.'));
  root.append(button, panel);

  const label = () => button.setAttribute('aria-label', `Page width: ${nameOf(current())}`);
  function setOpen(open, { focusButton = false } = {}) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) panel.querySelector('input:checked')?.focus();
    if (!open && focusButton) button.focus();
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(panel.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !root.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false, { focusButton: true });
  });
  // Arrow keys move between the choices and apply each one right away, so you can compare.
  panel.addEventListener('change', (e) => {
    apply(e.target.value);
    label();
    announce(`Page width: ${nameOf(e.target.value)}`);
  });
  label();

  return {
    // shown on chapter pages only
    setRoute(id) {
      setOpen(false);
      root.hidden = !id;
    },
  };
}
