// Reusable pieces for chapters: reading sections, lab panels, metrics, status,
// callouts, sliders, glossary terms, confirmations and announcements.
import { h, showTip, hideTip } from './dom.js';
import { countUp } from './motion.js';

// ---------------------------------------------------------------------------
// Icons: small inline SVGs that follow the text color. Decorative unless a label is given.
// ---------------------------------------------------------------------------
const ICONS = {
  menu: 'M2 4h12M2 8h12M2 12h12',
  close: 'M4 4l8 8M12 4l-8 8',
  sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6zM8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9L13 13M3 13l1.1-1.1M11.9 4.1L13 3',
  moon: 'M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z',
  pulse: 'M1 8h3l2-5 4 10 2-5h3',
  width: 'M2 3v10M14 3v10M5 8h6M5 8l2-2M5 8l2 2M11 8l-2-2M11 8l-2 2',
  check: 'M3 8.5l3.2 3L13 4.5',
  dot: 'M8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  right: 'M3 8h10M9 4l4 4-4 4',
  left: 'M13 8H3M7 4L3 8l4 4',
  chevron: 'M6 4l4 4-4 4',
  copy: 'M5.5 5.5V3a1 1 0 0 1 1-1H13a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-2.5M3 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z',
  play: 'M5 3.5v9l7-4.5z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  restart: 'M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8',
  flask: 'M6 2h4M6.5 2v4L3 13a1 1 0 0 0 .9 1.5h8.2A1 1 0 0 0 13 13L9.5 6V2M5 10h6',
  file: 'M4 1.8h5l3 3v9.4H4zM9 1.8v3h3',
  chip: 'M4.5 4.5h7v7h-7zM6.5 1.5v3M9.5 1.5v3M6.5 11.5v3M9.5 11.5v3M1.5 6.5h3M1.5 9.5h3M11.5 6.5h3M11.5 9.5h3',
  download: 'M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11',
  alert: 'M8 2L1.5 13.5h13zM8 6.5v3.2M8 11.6v.1',
  map: 'M2 3.5l4-1.5 4 1.5 4-1.5v10.5l-4 1.5-4-1.5-4 1.5zM6 2v10.5M10 3.5V14',
  book: 'M2 3c2-1 4-1 6 .5C10 2 12 2 14 3v10c-2-1-4-1-6 .5C6 12 4 12 2 13zM8 3.5v10',
};

export function icon(name, label = null) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `icon icon-${name}`);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] || ICONS.dot);
  svg.append(path);
  return svg;
}

// ---------------------------------------------------------------------------
// Page structure: a chapter is reading sections, with lab panels for the experiments.
// ---------------------------------------------------------------------------

// The one core idea of a chapter, as a restrained callout right under the title.
export function bigIdea(...content) {
  return h('p', { class: 'core-idea' }, h('span', { class: 'core-label' }, 'Core idea'), ' ', ...content);
}

// A reading section: a heading and ordinary text, no box around it.
export function section(title, ...content) {
  return h('section', { class: 'section' }, title ? h('h2', {}, title) : null, ...content);
}

// Kept for the chapters' existing calls: the number is no longer drawn, the heading is enough.
export function step(n, title, ...content) {
  return section(title, ...content);
}

export function card(title, ...content) {
  return section(title, ...content);
}

// A lab: the interactive part of a section. A header (title, optional live status),
// then a body. opts may be a plain title.
let labCount = 0;
export function lab(opts, ...content) {
  const { title = null, status = null, kicker = 'Lab', className = '' } = (typeof opts === 'object' && opts && !(opts instanceof Node)) ? opts : { title: opts };
  const id = `lab-${++labCount}`;
  const head = title || status
    ? h('div', { class: 'lab-head' },
      h('span', { class: 'lab-kicker' }, icon('flask'), kicker),
      title ? h('h3', { id }, title) : null,
      status ? h('div', { class: 'lab-status' }, status) : null)
    : null;
  return h('div', { class: `lab ${className}`.trim(), role: 'group', 'aria-labelledby': title ? id : undefined },
    head, h('div', { class: 'lab-body' }, ...content));
}

// Experiments to try, placed near the control they use.
export function tryThis(...items) {
  return h('div', { class: 'try' }, h('h3', {}, 'Try this'), h('ul', {}, items.map((i) => h('li', {}, i))));
}

export function misconception(myth, ...truth) {
  return h('div', { class: 'misconception' }, h('strong', {}, 'Myth: '), myth, ' ', h('strong', {}, 'Reality: '), ...truth);
}

export function note(...content) {
  return h('div', { class: 'note' }, ...content);
}

// One number with what it means. Used in rows; see metricGrid for a labeled grid.
export function stat(value, label) {
  return h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
}

// A stat whose number rolls from `from` up or down to `to`.
export function rollingStat(from, to, format, label) {
  const b = h('b', {});
  countUp(b, from, to, format);
  return h('div', { class: 'stat' }, b, h('span', {}, label));
}

// Labeled numbers in a responsive grid: [{ label, value, hint }]
export function metricGrid(items, { className = '' } = {}) {
  return h('dl', { class: `metrics ${className}`.trim() }, items.filter(Boolean).map((m) => h('div', { class: `metric${m.emphasis ? ' emphasis' : ''}` },
    h('dt', {}, m.label),
    h('dd', {}, h('span', { class: 'metric-value' }, m.value), m.hint ? h('span', { class: 'metric-hint' }, m.hint) : null))));
}

// A small status label with a shape as well as a color: idle, running, paused, done, error.
const STATUS_ICON = { running: 'pulse', done: 'check', error: 'alert', paused: 'pause', idle: 'dot', stale: 'alert' };
export function statusPill(kind, text) {
  return h('span', { class: `status-pill is-${kind}` }, icon(STATUS_ICON[kind] || 'dot'), h('span', {}, text));
}

export function slider({ label, min, max, step = 1, value, format = (v) => v, oninput }) {
  const out = h('output', {}, format(value));
  const input = h('input', {
    type: 'range', min, max, step, value,
    oninput: (e) => {
      const v = Number(e.target.value);
      out.textContent = format(v);
      input.setAttribute('aria-valuetext', format(v));
      oninput(v);
    },
  });
  input.setAttribute('aria-valuetext', format(value));
  return h('label', { class: 'field' }, h('span', { class: 'field-top' }, h('span', {}, label), out), input);
}

// Independent toggle buttons that pick one mode (aria-pressed on each).
export function segmented(options, value, onchange, { label = null } = {}) {
  const wrap = h('div', { class: 'segmented', role: 'group', 'aria-label': label || undefined });
  const render = (current) => {
    wrap.replaceChildren(...options.map(([key, text]) => h('button', {
      type: 'button',
      class: key === current ? 'on' : '',
      'aria-pressed': key === current ? 'true' : 'false',
      onclick: () => {
        render(key);
        onchange(key);
      },
    }, text)));
  };
  render(value);
  return wrap;
}

// Chapters refer to each other by id; the number comes from the current order,
// so reordering chapters never leaves a stale "see chapter 4" behind.
let chapters = []; // every chapter's meta, in reading order
export function setChapterOrder(metas) {
  chapters = metas;
}
export function chapterNumber(id) {
  return chapters.findIndex((c) => c.id === id) + 1;
}
export function chaptersInPart(part) {
  return chapters.filter((c) => c.part === part);
}
export function chapterLink(id, text = `chapter ${chapterNumber(id)}`) {
  return h('a', { href: `#/${id}` }, text);
}

// What a chapter needs before it can run, and the way to get it.
// actions: nodes (links or buttons). The page you're on stays one click away.
export function prereq(title, body, ...actions) {
  return h('div', { class: 'prereq', role: 'status' },
    h('div', { class: 'prereq-icon' }, icon('alert')),
    h('div', {}, h('h2', {}, title), body ? (body instanceof Node ? body : h('p', {}, body)) : null, actions.length ? h('div', { class: 'row' }, actions) : null));
}

export function needsData() {
  return prereq('First, pick some text',
    `This chapter works on your own text. Pick a file or a sample in chapter ${chapterNumber('data')}, then come back: you'll find this page where you left it.`,
    h('a', { class: 'button primary', href: '#/data' }, `Go to chapter ${chapterNumber('data')}: Your text`, icon('right')));
}

// One keyboard stop for a long row of items (shaded characters, say): arrow
// keys move a highlight, Enter or Space acts on it. Avoids hundreds of tab stops.
// items(): the current elements. onMove(i, el) and onActivate(i, el) are optional.
export function rovingKeys(container, { items, onMove = null, onActivate = null, label }) {
  let index = -1;
  container.tabIndex = 0;
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', label);
  const mark = () => {
    const list = items();
    list.forEach((el, i) => el.classList.toggle('kb-focus', i === index));
    return list[index];
  };
  container.addEventListener('keydown', (e) => {
    const list = items();
    if (!list.length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') index = Math.min(list.length - 1, index + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') index = index < 0 ? list.length - 1 : Math.max(0, index - 1);
    else if (e.key === 'Home') index = 0;
    else if (e.key === 'End') index = list.length - 1;
    else if ((e.key === 'Enter' || e.key === ' ') && index >= 0 && onActivate) {
      e.preventDefault();
      onActivate(index, list[index]);
      return;
    } else return;
    e.preventDefault();
    const el = mark();
    if (el && onMove) onMove(index, el);
  });
  container.addEventListener('blur', () => {
    items().forEach((el) => el.classList.remove('kb-focus'));
    hideTip();
  });
  return {
    reset() {
      index = -1;
    },
    get index() {
      return index;
    },
  };
}

// The tooltip for an element reached by keyboard: placed under it.
export function tipBelow(el, content) {
  const r = el.getBoundingClientRect();
  showTip({ clientX: r.left, clientY: r.bottom + 4 }, content);
}

// ---------------------------------------------------------------------------
// Announcements: one polite live region for meaningful changes (not every step).
// ---------------------------------------------------------------------------
let announcer = null;
export function announce(message, { assertive = false } = {}) {
  if (!announcer) {
    announcer = h('div', { class: 'visually-hidden', 'aria-live': 'polite', 'aria-atomic': 'true' });
    document.body.append(announcer);
  }
  announcer.setAttribute('aria-live', assertive ? 'assertive' : 'polite');
  announcer.textContent = '';
  // a fresh text node, a moment later, so repeated messages are read again
  setTimeout(() => {
    announcer.textContent = message;
  }, 60);
}

// ---------------------------------------------------------------------------
// Confirmation for things that can't be undone. Resolves true or false.
// Uses <dialog>: focus stays inside, Escape cancels, focus returns afterwards.
// ---------------------------------------------------------------------------
export function confirmDialog({ title, body, confirm = 'Continue', cancel = 'Cancel', danger = true }) {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    const yes = h('button', { type: 'button', class: danger ? 'danger' : 'primary', onclick: () => close(true) }, confirm);
    const no = h('button', { type: 'button', onclick: () => close(false) }, cancel);
    const dialog = h('dialog', { class: 'confirm', 'aria-labelledby': 'confirm-title' },
      h('h2', { id: 'confirm-title' }, title),
      ...(Array.isArray(body) ? body : [body]).map((b) => (typeof b === 'string' ? h('p', {}, b) : b)),
      h('div', { class: 'row confirm-actions' }, no, yes));
    let done = false;
    function close(value) {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      if (returnTo?.isConnected) returnTo.focus();
      resolve(value);
    }
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(false);
    });
    document.body.append(dialog);
    if (dialog.showModal) {
      dialog.showModal();
      no.focus(); // the safe choice has focus
    } else {
      dialog.remove();
      resolve(window.confirm(`${title}\n\n${[].concat(body).filter((b) => typeof b === 'string').join('\n')}`));
    }
  });
}

// ---------------------------------------------------------------------------
// Glossary: a dotted word explains itself on hover, focus or tap. The
// definition is also in the page for screen readers (aria-describedby).
// ---------------------------------------------------------------------------
export const GLOSSARY = {
  token: 'A small piece of text the model reads and writes: here a single character; in real LLMs usually a word or part of a word. Each token has a number (its id).',
  tokenizer: 'The program that cuts text into tokens and gives each one its number. It also turns numbers back into text.',
  vocabulary: 'The full list of different tokens the model knows. Each one gets an id: 0, 1, 2...',
  probability: 'A number from 0 to 1 (0% to 100%) saying how likely something is. All the options together add up to 100%.',
  loss: 'How surprised the model was by the real answer, averaged over many guesses: -log(probability it gave the right answer). Lower is better. 0 would mean always certain and always right. For next-token guesses it is also called cross-entropy.',
  'cross-entropy': 'The proper name for the average surprise: the average of -log(probability the model gave to what really came next). It is the loss LLMs are trained to lower. Entropy is the lowest it can go: the average surprise if the guesses were exactly the true odds of the text.',
  'learning rate': 'How big each nudge is. Every step, each number moves by learning rate × its gradient. Too small and learning crawls; too big and the numbers overshoot, so the loss jumps around instead of falling.',
  sampling: 'Picking the next token at random, weighted by the model\'s probabilities, like rolling a loaded die.',
  temperature: 'A knob on the sampler, not the model. Low temperature makes the likely options even more likely (safe and repetitive). High temperature evens things out (creative, then chaotic).',
  gradient: 'For every parameter: which direction, and how strongly, it should move to make the loss smaller.',
  parameter: 'One adjustable number inside the model (also called a weight). Training adjusts all of them. Your tiny GPT has tens of thousands; real LLMs have billions.',
  embedding: 'A list of numbers that stands for a token, or for a whole piece of text. Things with similar meanings end up with similar lists.',
  attention: 'The step where each position looks back at earlier positions and decides which ones matter for predicting what comes next.',
  context: 'The text the model can see when making its next guess. It has a maximum length (the context window); anything older is invisible.',
  logits: 'The raw scores the model outputs for every possible next token, before they are turned into probabilities with softmax.',
  softmax: 'A formula that turns any list of scores into probabilities: make each score positive with e^score, then divide by the total.',
  epoch: 'One full pass over the training text.',
  overfitting: 'When a model memorizes its training text instead of learning patterns that work on new text. You see it when validation loss stops falling while training loss keeps dropping.',
  validation: 'A slice of your text the model never trains on. Its loss shows how well the model does on text it has not seen.',
  bpe: 'Byte Pair Encoding: a tokenizer that starts from characters and repeatedly merges the most common pairs, so frequent words become single tokens.',
  quantization: 'Storing each weight with fewer bits (for example 4 bits instead of 32) so the model downloads faster and fits in memory, at a small cost in quality.',
  rag: 'Retrieval-Augmented Generation: find the parts of your documents that match the question and paste them into the prompt. The model itself does not change.',
  chunk: 'A small piece of your document, a few sentences long. Documents are split into chunks so the best-matching pieces can be found.',
};

const defId = (key) => `def-${key.replace(/[^a-z0-9]+/gi, '-')}`; // "learning rate" → def-learning-rate

export function term(key, text = key) {
  return h('span', { class: 'term', 'data-term': key, tabindex: '0', 'aria-describedby': defId(key) }, text);
}

export function installGlossary() {
  // the definitions, once, for aria-describedby
  document.body.append(h('div', { hidden: true }, Object.entries(GLOSSARY).map(([key, def]) => h('span', { id: defId(key) }, def))));
  let pinned = null; // a term opened by tap or keyboard stays open until dismissed
  const show = (el, e = null) => {
    const def = GLOSSARY[el.dataset.term];
    if (!def) return;
    const rect = el.getBoundingClientRect();
    const at = e && e.clientX !== undefined && e.pointerType === 'mouse' ? e : { clientX: rect.left, clientY: rect.bottom + 2 };
    showTip(at, h('div', {}, h('div', { class: 'tip-title' }, el.dataset.term), def));
  };
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest?.('.term');
    if (el && e.pointerType === 'mouse') show(el, e);
  });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest?.('.term');
    if (el && e.pointerType === 'mouse' && el !== pinned) hideTip();
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('.term');
    if (el) {
      pinned = el;
      show(el);
    }
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.closest?.('.term')) {
      pinned = null;
      hideTip();
    }
  });
  // a tap toggles the definition (focus also lands on the term)
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('.term');
    if (!el) return;
    if (pinned === el && e.detail > 0 && el.dataset.shown === '1') {
      el.dataset.shown = '';
      hideTip();
      return;
    }
    pinned = el;
    el.dataset.shown = '1';
    show(el);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      pinned = null;
      hideTip();
    }
  });
}
