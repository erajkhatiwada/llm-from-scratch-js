// The overview (#/): what this course is, where you are, and every chapter
// grouped by part. It speaks in plain words only: no idea appears here before a
// chapter explains it, and nothing heavy is downloaded or started here.
import { h, showChar, chipColor } from './lib/dom.js';
import { icon } from './lib/ui.js';
import { barList } from './lib/charts.js';
import { state } from './state.js';
import { load } from './lib/store.js';
import { MODELS } from './real/llm.js';
import { encode } from './chapters/01-numbers.js';

const pad = (n) => String(n).padStart(2, '0');

// The preview's example word, encoded with chapter 1's real character list.
const WORD = 'hello';
// Made-up chances for the character after "hello", only to show the shape of a prediction.
const ILLUSTRATIVE_NEXT = [[' ', 0.46], [',', 0.18], ['!', 0.11], ['.', 0.08], ['w', 0.03]];

function preview() {
  const ids = encode(WORD);
  const stage = (label, ...content) => h('div', { class: 'stage-row' }, h('span', { class: 'stage-label' }, label), h('div', { class: 'stage-body' }, ...content));
  const tall = (el) => { el.classList.add('top'); return el; }; // a label for a list: level with its first line
  const arrow = () => h('div', { class: 'stage-arrow', 'aria-hidden': 'true' }, '↓');
  return h('figure', { class: 'pipeline-preview' },
    h('figcaption', {}, h('span', {}, 'One step of a language model'), h('span', { class: 'pill' }, 'Illustrative')),
    stage('Text', h('div', { class: 'tokens' }, [...WORD].map((ch) => h('span', { class: 'tok', style: { background: chipColor(ch) } }, showChar(ch))))),
    arrow(),
    stage('Token ids', h('div', { class: 'id-row mono' }, ids.map((id) => h('span', {}, id)))),
    arrow(),
    stage('Model', h('div', { class: 'model-box' }, icon('chip'), 'Tiny GPT: numbers in, chances out')),
    arrow(),
    tall(stage('Next character',
      barList(ILLUSTRATIVE_NEXT.map(([ch, p]) => ({ label: showChar(ch), value: p })), { max: 0.5, format: (v) => `${Math.round(v * 100)}%` }))),
    h('p', { class: 'preview-note' }, 'The ids are real (chapter 1\'s list of characters). The chances are made up: your own model will compute real ones. ',
      'Your tiny GPT predicts the next ', h('b', {}, 'character'), '; real LLMs predict the next ', h('b', {}, 'token'), ', a word piece.'));
}

export function renderOverview(root, metas, parts) {
  const visited = (m) => state.visited.has(m.id);
  const last = metas.find((m) => m.id === load('lastChapter'));
  const minutes = metas.reduce((sum, m) => sum + (m.minutes || 0), 0);
  const cta = last
    ? { href: `#/${last.id}`, label: `Continue chapter ${pad(metas.indexOf(last) + 1)}: ${last.title}` }
    : { href: `#/${metas[0].id}`, label: 'Start learning' };

  const pathHeading = h('h2', { id: 'learning-path', tabindex: '-1' }, 'Your learning path');
  const roadmap = h('section', { class: 'roadmap-section', 'aria-labelledby': 'learning-path' },
    pathHeading,
    h('p', { class: 'muted' }, 'Four parts, one idea per chapter. Each chapter builds on the one before; you can still open any of them.'),
    h('ol', { class: 'part-cards' }, Object.entries(parts).map(([p, info]) => {
      const list = metas.filter((m) => m.part === Number(p));
      const mins = list.reduce((sum, m) => sum + (m.minutes || 0), 0);
      const seen = list.filter(visited).length;
      return h('li', { class: 'part-card' },
        h('div', { class: 'part-card-head' },
          h('span', { class: 'part-num', 'aria-hidden': 'true' }, pad(Number(p))),
          h('div', {},
            h('h3', {}, h('span', { class: 'visually-hidden' }, `Part ${p}: `), info.name),
            h('p', {}, info.blurb)),
          h('span', { class: 'part-meta' }, `${list.length} chapters · ${mins} min`, h('br'), `${seen} of ${list.length} visited`)),
        h('ol', { class: 'lesson-list' }, list.map((m) => h('li', {}, h('a', { href: `#/${m.id}`, class: visited(m) ? 'visited' : '' },
          h('span', { class: 'num' }, pad(metas.indexOf(m) + 1)),
          h('span', { class: 'lesson-text' }, h('b', {}, m.title), h('span', {}, m.promise)),
          h('span', { class: 'lesson-meta' }, m.minutes ? `${m.minutes} min` : ''),
          visited(m)
            ? h('span', { class: 'lesson-state' }, icon('check', 'visited'))
            : h('span', { class: 'lesson-state' }, icon('right')))))));
    })));

  const small = MODELS[0];
  const big = MODELS[1];
  root.append(h('div', { class: 'overview' },
    h('section', { class: 'hero' },
      h('div', { class: 'hero-text' },
        h('p', { class: 'eyebrow' }, 'Interactive learning lab'),
        h('h1', {}, 'Build a language model.', h('br'), h('span', {}, 'See every step.')),
        h('p', { class: 'hero-lead' }, 'Start with how text becomes numbers. Then train a tiny GPT on text you choose, watch it learn, '
          + 'and finish by chatting with your own file through a real LLM.'),
        h('div', { class: 'actions' },
          h('a', { class: 'button primary large', href: cta.href }, cta.label, icon('right')),
          h('button', {
            type: 'button',
            class: 'large',
            onclick: () => {
              roadmap.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              pathHeading.focus({ preventScroll: true });
            },
          }, 'View learning path')),
        h('ul', { class: 'facts' },
          h('li', {}, h('b', {}, metas.length), ' chapters'),
          h('li', {}, h('b', {}, `~${minutes}`), ' minutes'),
          h('li', {}, 'No installs or accounts'))),
      preview()),
    h('aside', { class: 'local-note', 'aria-label': 'Where things run' },
      icon('chip'),
      h('div', {},
        h('b', {}, 'Everything runs on your device. '),
        'Your text is never uploaded. Parts 1 and 2 need nothing extra (sample texts and a 2 MB tokenizer load only when you pick them). ',
        `Part 3 downloads a real model when you press Download: ${small.name} (about ${small.webgpu.mb}–${small.wasm.mb} MB) or ${big.name} (about ${big.webgpu.mb}–${big.wasm.mb} MB), depending on your device. `,
        'Part 4 adds a 23 MB embedding model. Your browser keeps downloads for next time.')),
    roadmap,
  ));
}
