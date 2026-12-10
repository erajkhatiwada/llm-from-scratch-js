// Tiny helpers for building the page without a framework.

// h('div', { class: 'card', onclick: fn }, 'text', childNode, [more, children])
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key === 'html') el.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// Show a character so whitespace is visible.
export function showChar(ch) {
  if (ch === ' ') return '␣';
  if (ch === '\n') return '↵';
  if (ch === '\t') return '⇥';
  if (ch === '\r') return '␍';
  return ch;
}

// The same token always gets the same color, so colors don't shuffle when pieces are glued.
export function chipColor(text) {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return `var(--chip-${1 + (hash % 5)})`;
}

// Like showChar, but only line breaks change: for shaded text that should stay compact.
export function inlineChar(ch) {
  return ch === '\n' ? '↵' : ch;
}

export function fmt(n, digits = 2) {
  return Number(n).toFixed(digits);
}

export function fmtInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

export function pct(p) {
  if (p >= 0.995) return '100%';
  if (p >= 0.1) return `${(p * 100).toFixed(0)}%`;
  if (p >= 0.01) return `${(p * 100).toFixed(1)}%`;
  if (p >= 0.0001) return `${(p * 100).toFixed(2)}%`;
  return '<0.01%';
}

// A loss in nats is easier to feel as "how many equally likely options".
export function options(loss) {
  const k = Math.exp(loss);
  return k >= 10 ? k.toFixed(0) : k.toFixed(1);
}

// One shared floating tooltip.
let tip;
export function showTip(event, content) {
  if (!tip) {
    tip = h('div', { class: 'tooltip', role: 'tooltip' });
    document.body.append(tip);
  }
  clear(tip);
  if (typeof content === 'string') tip.textContent = content;
  else tip.append(content);
  tip.style.display = 'block';
  const pad = 14;
  const { innerWidth, innerHeight } = window;
  const rect = tip.getBoundingClientRect();
  let x = event.clientX + pad;
  let y = event.clientY + pad;
  if (x + rect.width > innerWidth - 8) x = event.clientX - rect.width - pad;
  if (y + rect.height > innerHeight - 8) y = event.clientY - rect.height - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

// Show a tooltip on an element for mouse hover, and on tap for touch and pen.
// content: a function returning a string or node (built only when shown).
export function tipOn(el, content) {
  el.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && showTip(e, content()));
  el.addEventListener('pointerdown', (e) => e.pointerType !== 'mouse' && showTip(e, content()));
  el.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hideTip());
  return el;
}

export function hideTip() {
  if (tip) tip.style.display = 'none';
}
// a fixed tooltip would drift away from what it describes
window.addEventListener('scroll', hideTip, { passive: true });

// Read a CSS custom property, so canvas drawings follow light/dark mode.
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Copy text to the clipboard and say so on the button for a moment.
export async function copyText(text, button) {
  const label = button.dataset.label || button.textContent;
  button.dataset.label = label;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Couldn\'t copy';
  }
  setTimeout(() => {
    button.textContent = label;
  }, 1600);
}

// The frame around a piece of real source code: a title and language, a copy
// button and a line-wrap switch. `getSource` returns the text to copy.
function codeDisclosure(title, note, pre, getSource) {
  const copy = h('button', { type: 'button', class: 'small', onclick: () => copyText(getSource(), copy) }, 'Copy');
  const wrap = h('button', {
    type: 'button',
    class: 'small',
    'aria-pressed': 'false',
    onclick: () => {
      const wrapping = !pre.classList.toggle('nowrap');
      wrap.setAttribute('aria-pressed', String(wrapping));
    },
  }, 'Wrap lines');
  pre.classList.add('nowrap');
  pre.tabIndex = 0; // long lines scroll sideways: reachable by keyboard too
  return h('details', { class: 'code' },
    h('summary', {}, h('span', {}, title), h('span', { class: 'code-lang' }, 'JavaScript')),
    h('div', { class: 'code-bar' }, h('p', { class: 'muted small' }, note), h('span', { class: 'row' }, wrap, copy)),
    pre);
}

// A <details> block showing the real source of the functions that just ran.
export function codeBlock(title, ...fns) {
  const source = fns.map((fn) => (typeof fn === 'function' ? fn.toString() : String(fn))).join('\n\n');
  const pre = h('pre', {}, h('code', {}, source));
  return codeDisclosure(title, 'This is the actual code running on this page.', pre, () => source);
}

// Same as codeBlock, but reads functions straight out of one of this site's
// files, e.g. codeFromFile('The training step', 'js/gpt/worker.js', ['trainStep']).
export function codeFromFile(title, url, names) {
  const code = h('code', {}, 'Loading…');
  const pre = h('pre', {}, code);
  const details = codeDisclosure(title, `This is the actual code running on this page, from ${url}.`, pre, () => code.textContent);
  details.addEventListener('toggle', async () => {
    if (!details.open || details.dataset.loaded) return;
    details.dataset.loaded = '1';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(res.status);
      const source = await res.text();
      code.textContent = names.map((name) => extractFunction(source, name)).join('\n\n');
    } catch {
      details.dataset.loaded = ''; // let the next open try again
      code.textContent = `Couldn't load ${url} just now. Close and open this box to try again, or read the file in the site's source.`;
    }
  });
  return details;
}

function extractFunction(source, name) {
  const start = source.search(new RegExp(`(^|\\n)(export )?(async )?function ${name}\\b`));
  if (start < 0) return `// ${name} not found`;
  // include the comment lines right above the function
  let from = start;
  const before = source.slice(0, start).split('\n');
  while (before.length && /^\s*\/\//.test(before[before.length - 1])) {
    from -= before.pop().length + 1;
  }
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(from, i + 1).trim();
  }
  return source.slice(from).trim();
}

export function debounce(fn, ms = 150) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
