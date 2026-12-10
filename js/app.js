// The app shell: header, sidebar (course progress, chapters by part, your
// workspace), routing (#/ is the overview, #/chapter-id a chapter), the mobile
// chapter drawer, the Activity control, and the light/dark switch.
import { h, clear, fmtInt, hideTip } from './lib/dom.js';
import { state, on, markVisited } from './state.js';
import { installGlossary, setChapterOrder, icon, confirmDialog } from './lib/ui.js';
import { renderOverview } from './overview.js';
import { reducedMotion, stopFlights } from './lib/motion.js';
import { installActivity } from './activity.js';
import { installWidthControl } from './width.js';
import { llm, restoreModel } from './real/llm.js';
import { rag } from './real/rag.js';
import { clearAll, save } from './lib/store.js';

import * as numbers from './chapters/01-numbers.js';
import * as tokenizers from './chapters/02-tokenizers.js';
import * as data from './chapters/03-data.js';
import * as game from './chapters/04-game.js';
import * as counting from './chapters/05-counting.js';
import * as learning from './chapters/06-learning.js';
import * as transformer from './chapters/07-transformer.js';
import * as machine from './chapters/08-machine.js';
import * as training from './chapters/09-training.js';
import * as inside from './chapters/10-inside.js';
import * as generate from './chapters/11-generate.js';
import * as download from './chapters/12-download.js';
import * as sampler from './chapters/13-sampler.js';
import * as chat from './chapters/14-chat.js';
import * as embed from './chapters/15-embed.js';
import * as ask from './chapters/16-ask.js';

// The four milestones of the course.
// index.html keeps a plain copy of these parts and every chapter's title and promise, for search engines: change it with them.
const PARTS = {
  1: { name: 'Text becomes numbers', blurb: 'How text turns into the numbers a model reads, and how a tokenizer cuts it into pieces. Works right away, no setup.' },
  2: { name: 'Build a tiny GPT', blurb: 'Build your own small GPT, train it on text you choose, look inside it and let it write.' },
  3: { name: 'A real LLM in your browser', blurb: 'Download a real open model, pick its next tokens yourself, and see what a chat looks like to it.' },
  4: { name: 'Chat with your file', blurb: 'Find the right parts of your file by meaning, and let a real LLM answer from them.' },
};

// The order beginners meet the ideas in: text -> numbers -> tokens, then a model
// that predicts the next token, then a real LLM, then chatting with your file.
const CHAPTERS = [numbers, tokenizers, data, game, counting, learning, transformer, machine, training, inside, generate,
  download, sampler, chat, embed, ask];
setChapterOrder(CHAPTERS.map((c) => c.meta));

const main = document.getElementById('main');
const path = document.getElementById('path');
const nav = document.getElementById('nav');
const workspace = document.getElementById('workspace');
const sidebar = document.getElementById('sidebar');
const scrim = document.getElementById('scrim');
const menuButton = document.getElementById('menu-button');
const activityRoot = document.getElementById('activity');
const themeToggle = document.getElementById('theme-toggle');
const githubLink = document.getElementById('github-link');
const brand = document.querySelector('.brand');
const activity = installActivity(activityRoot);
const widthRoot = document.getElementById('width-control');
const widthControl = installWidthControl(widthRoot);
let cleanup = null;

const pad = (n) => String(n).padStart(2, '0');

// -1 is the overview: an empty or unknown address lands there.
function chapterIndex() {
  const id = location.hash.replace(/^#\/?/, '');
  return CHAPTERS.findIndex((c) => c.meta.id === id);
}

// ---------------------------------------------------------------------------
// Sidebar: course progress, then the chapters grouped by part
// ---------------------------------------------------------------------------

// Parts the learner opened or closed by hand, for this visit.
const partsOpen = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('nav-parts')) || {};
  } catch {
    return {};
  }
})();
function rememberParts() {
  try {
    sessionStorage.setItem('nav-parts', JSON.stringify(partsOpen));
  } catch {
    // storage is switched off: the groups reset on reload
  }
}

function renderNav(activeId) {
  const visited = CHAPTERS.filter((c) => state.visited.has(c.meta.id)).length;
  path.replaceChildren(
    h('div', { class: 'eyebrow' }, 'Course progress'),
    h('div', { class: 'path-row' }, h('b', {}, `${visited} of ${CHAPTERS.length}`), h('span', { class: 'muted' }, 'chapters visited')),
    h('div', {
      class: 'progress', role: 'progressbar', 'aria-label': 'Chapters visited',
      'aria-valuemin': 0, 'aria-valuemax': CHAPTERS.length, 'aria-valuenow': visited,
      'aria-valuetext': `${visited} of ${CHAPTERS.length} chapters visited`,
    }, h('span', { style: { width: `${(visited / CHAPTERS.length) * 100}%` } })));

  const activePart = CHAPTERS.find((c) => c.meta.id === activeId)?.meta.part;
  const link = (id, num, title, seen) => h('a', {
    href: `#/${id}`, class: id === activeId ? 'active' : '', 'aria-current': id === activeId ? 'page' : undefined,
  }, h('span', { class: 'num' }, num), h('span', { class: 'title' }, title),
  seen ? h('span', { class: 'seen' }, icon('check'), h('span', { class: 'visually-hidden' }, ' (visited)')) : null);

  nav.replaceChildren(link('', '00', 'Overview', false), ...Object.entries(PARTS).map(([p, info]) => {
    const part = Number(p);
    const list = CHAPTERS.filter((c) => c.meta.part === part);
    const seen = list.filter((c) => state.visited.has(c.meta.id)).length;
    // the current part is always open; the others keep the state you gave them
    const open = part === activePart || (partsOpen[p] ?? activePart === undefined);
    const summary = h('summary', {},
      icon('chevron'),
      h('span', { class: 'part-name' }, h('small', {}, `Part ${p}`), info.name),
      h('span', { class: 'part-count' }, `${seen}/${list.length}`, h('span', { class: 'visually-hidden' }, ' visited')));
    const group = h('details', { class: 'nav-part', open }, summary,
      h('ul', {}, list.map((c) => h('li', {}, link(c.meta.id, pad(CHAPTERS.indexOf(c) + 1), c.meta.title, state.visited.has(c.meta.id))))));
    summary.addEventListener('click', () => {
      partsOpen[p] = !group.open;
      rememberParts();
    });
    return group;
  }));
}

// ---------------------------------------------------------------------------
// Your workspace: what you've chosen and built so far, each with the chapter
// that changes it. Things appear only once they exist.
// ---------------------------------------------------------------------------
function renderWorkspace() {
  clear(workspace);
  if (!state.data && llm.status === 'none') {
    if (state.visited.size > 1) workspace.append(freshButton());
    return;
  }
  const item = (label, value, href, linkText, kind = null) => h('li', { class: kind ? `ws-${kind}` : '' },
    h('span', { class: 'ws-label' }, label),
    h('span', { class: 'ws-value' }, value),
    href ? h('a', { href, class: 'small' }, linkText) : null);
  const g = state.gpt;
  const items = [];
  if (state.data) {
    items.push(item('Your text', `${state.data.name} · ${fmtInt(state.data.text.length)} characters`, '#/data', 'Change'));
  } else {
    items.push(item('Your text', 'Not chosen yet', '#/data', 'Pick text'));
  }
  if (state.data && g.status !== 'idle') {
    const value = {
      training: `Training · step ${fmtInt(g.step)} of ${fmtInt(g.maxSteps)}`,
      paused: `Paused at step ${fmtInt(g.step)} of ${fmtInt(g.maxSteps)}`,
      done: `Trained · ${fmtInt(g.step)} steps`,
      error: 'Stopped by an error',
    }[g.status];
    items.push(item('Tiny GPT', value, '#/training', 'Open', g.status === 'error' ? 'error' : null));
  }
  if (llm.status !== 'none') {
    const name = llm.modelInfo?.name || 'Real LLM';
    const value = {
      loading: `${name} · downloading ${Math.round(llm.progress * 100)}%`,
      ready: `${name} · ready ${llm.deviceLabel}`,
      error: `${name} · failed to load`,
    }[llm.status];
    items.push(item('Real LLM', value, '#/download', llm.status === 'error' ? 'Retry' : 'Models', llm.status === 'error' ? 'error' : null));
  }
  if (state.data && rag.vectors.length) {
    const current = rag.dataName === state.data.name;
    items.push(item('File index', current ? `${rag.vectors.length} chunks embedded` : 'Built for a different text', '#/embed', current ? 'Open' : 'Rebuild', current ? null : 'stale'));
  }
  workspace.append(h('div', { class: 'eyebrow' }, 'Your workspace'), h('ul', { class: 'ws-list' }, items), freshButton());
}

function freshButton() {
  return h('button', { type: 'button', class: 'small subtle start-fresh', onclick: startFresh }, icon('restart'), 'Start fresh…');
}

let wsQueued = false;
function queueWorkspace() {
  if (wsQueued) return;
  wsQueued = true;
  requestAnimationFrame(() => {
    wsQueued = false;
    renderWorkspace();
  });
}
on('data', queueWorkspace);
on('gpt', queueWorkspace);
on('llm', queueWorkspace);
on('rag', queueWorkspace);

// Forget everything saved and go back to the overview. Downloaded models stay in
// the browser's cache, so loading one again later is quick.
let startingFresh = false;
async function startFresh() {
  const ok = await confirmDialog({
    title: 'Start fresh?',
    body: [
      'This forgets your chosen text, your trained GPT, your file index and your progress in every chapter, then reloads the page.',
      'Models you downloaded stay in your browser\'s cache, so loading them again is quick.',
    ],
    confirm: 'Forget everything',
    cancel: 'Keep my progress',
  });
  if (!ok) return;
  startingFresh = true;
  await clearAll();
  try {
    sessionStorage.removeItem('scroll');
    sessionStorage.removeItem('nav-parts');
  } catch {
    // storage is switched off: nothing to remove
  }
  location.hash = '#/';
  location.reload();
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// The first chapter steps back to the overview, and the last one returns to it.
function chapterFoot(i) {
  const prev = CHAPTERS[i - 1]?.meta || { id: '', title: 'Overview' };
  const last = i + 1 >= CHAPTERS.length;
  const next = CHAPTERS[i + 1]?.meta || { id: '', title: 'Back to the overview' };
  return h('nav', { class: 'chapter-foot', 'aria-label': 'Previous and next chapter' },
    h('a', { class: 'prev', href: `#/${prev.id}` }, icon('left'), h('span', {}, h('small', {}, 'Previous'), prev.title)),
    h('a', { class: 'next', href: `#/${next.id}` }, h('span', {}, h('small', {}, last ? 'You finished the course' : `Next · Chapter ${pad(i + 2)}`), next.title), icon('right')));
}

function siteFoot() {
  return h('footer', { class: 'site-foot' },
    'LLM from scratch · The models run on your device · Your file is never uploaded');
}

function focusHeading() {
  const heading = main.querySelector('h1');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  } else {
    main.focus({ preventScroll: true });
  }
}

// moveFocus: after a route change, focus goes to the new heading. Not on the
// first load: the browser starts at the top, where the skip link is.
function renderRoute(moveFocus = true) {
  const i = chapterIndex();
  if (cleanup) cleanup();
  cleanup = null;
  hideTip();
  stopFlights();
  clear(main);
  main.classList.toggle('wide', i < 0); // the overview uses the wide layout, chapters one column
  window.scrollTo(0, 0);
  if (i < 0) {
    renderOverview(main, CHAPTERS.map((c) => c.meta), PARTS);
    main.append(siteFoot());
    renderNav('');
    activity.setRoute('');
    widthControl.setRoute('');
    document.title = 'LLM from scratch, in your browser';
  } else {
    const chapter = CHAPTERS[i];
    const { part, title, promise, minutes } = chapter.meta;
    const body = h('div', { class: 'chapter-body' });
    main.append(
      h('header', { class: 'chapter-head' },
        h('p', { class: 'chapter-meta' },
          h('span', {}, `Part ${part} · ${PARTS[part].name}`),
          h('span', {}, `Chapter ${pad(i + 1)} of ${CHAPTERS.length}`),
          minutes ? h('span', {}, `${minutes} min`) : null),
        h('h1', {}, title),
        promise ? h('p', { class: 'promise' }, promise) : null),
      body,
      chapterFoot(i),
      siteFoot(),
    );
    cleanup = chapter.render(body) || null;
    markVisited(chapter.meta.id);
    save('lastChapter', chapter.meta.id);
    renderNav(chapter.meta.id);
    activity.setRoute(chapter.meta.id);
    widthControl.setRoute(chapter.meta.id);
    document.title = `${title} · LLM from scratch`;
  }
  renderWorkspace();
  setDrawer(false, { returnFocus: false });
  if (moveFocus) focusHeading();
}

// Chapters cross-fade into each other where the browser supports it.
let firstRoute = true;
function route() {
  if (firstRoute || !document.startViewTransition || reducedMotion()) renderRoute(!firstRoute);
  else document.startViewTransition(() => renderRoute());
  if (firstRoute) restoreScroll();
  firstRoute = false;
}

// A reload keeps your place on the page. (The rest of your progress is saved by lib/store.js.)
history.scrollRestoration = 'manual';
window.addEventListener('pagehide', () => {
  if (startingFresh) return;
  try {
    sessionStorage.setItem('scroll', JSON.stringify({ hash: location.hash, y: window.scrollY }));
  } catch {
    // storage is switched off: start at the top instead
  }
});
function restoreScroll() {
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem('scroll'));
  } catch {
    return;
  }
  if (!saved || saved.hash !== location.hash) return;
  const go = () => window.scrollTo(0, saved.y);
  requestAnimationFrame(go);
  setTimeout(() => window.scrollY < saved.y - 2 && go(), 400); // again, if the page was still growing
}

// The skip link moves focus to the page's heading (a plain #main link would change the route).
document.getElementById('skip-link').addEventListener('click', (e) => {
  e.preventDefault();
  focusHeading();
  main.scrollIntoView();
});

// ---------------------------------------------------------------------------
// The chapter drawer on small screens: a modal panel with a scrim. While it is
// open the page behind it is inert and doesn't scroll; Escape, the scrim, the
// button or picking a chapter closes it, and focus goes back where it was.
// ---------------------------------------------------------------------------
const narrow = window.matchMedia('(max-width: 899px)');
let drawerOpen = false;

function focusables(root) {
  return [...root.querySelectorAll('a[href], button:not([disabled]), summary, [tabindex="0"]')]
    .filter((el) => el.offsetParent !== null || el.tagName === 'SUMMARY');
}

function setDrawer(open, { returnFocus = true } = {}) {
  const wasOpen = drawerOpen;
  drawerOpen = open && narrow.matches;
  sidebar.classList.toggle('open', drawerOpen);
  scrim.hidden = !drawerOpen;
  menuButton.setAttribute('aria-expanded', String(drawerOpen));
  menuButton.setAttribute('aria-label', drawerOpen ? 'Close the chapter menu' : 'Open the chapter menu');
  menuButton.replaceChildren(icon(drawerOpen ? 'close' : 'menu'));
  document.documentElement.classList.toggle('drawer-open', drawerOpen);
  for (const el of [main, activityRoot, widthRoot, themeToggle, githubLink, brand]) el.inert = drawerOpen;
  sidebar.inert = narrow.matches && !drawerOpen; // closed and off screen: no hidden tab stops
  if (drawerOpen && !wasOpen) (nav.querySelector('[aria-current="page"]') || nav.querySelector('a'))?.focus();
  if (!drawerOpen && wasOpen && returnFocus) menuButton.focus();
}

menuButton.addEventListener('click', () => setDrawer(!drawerOpen));
scrim.addEventListener('click', () => setDrawer(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawerOpen) setDrawer(false);
  // keep Tab inside the drawer and its button while it is open
  if (e.key === 'Tab' && drawerOpen) {
    const items = [menuButton, ...focusables(sidebar)];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});
narrow.addEventListener('change', () => setDrawer(false, { returnFocus: false }));

// ---------------------------------------------------------------------------
// Light and dark. The system's setting is the default; index.html applies it,
// or a saved choice, before the page paints. Switching never redraws the page:
// charts and shaded text repaint themselves (see 'themechange' in lib/charts.js),
// so your inputs, chats and running experiments are untouched.
// ---------------------------------------------------------------------------
let themePicked = false;
try {
  themePicked = Boolean(localStorage.getItem('theme'));
} catch {
  // storage is switched off: nothing was saved
}
function showTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeToggle.replaceChildren(icon(dark ? 'sun' : 'moon'), h('span', { class: 'theme-label' }, dark ? 'Light' : 'Dark'));
  themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
}
function setTheme(dark) {
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  showTheme();
  window.dispatchEvent(new Event('themechange'));
}
themeToggle.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  themePicked = true;
  try {
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  } catch {
    // storage is switched off: the choice lasts until the page closes
  }
  setTheme(dark);
});
// Until the learner picks a theme, keep following the system when it switches (say, at sunset).
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (!themePicked) setTheme(e.matches);
});
showTheme();

installGlossary();
window.addEventListener('hashchange', route);
setDrawer(false, { returnFocus: false });
route();
restoreModel();
