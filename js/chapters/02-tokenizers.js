import { h, clear, fmtInt, debounce, tipOn, codeBlock, chipColor } from '../lib/dom.js';
import { bigIdea, section, lab, term, tryThis, misconception, note, stat, rollingStat, chapterLink, chapterNumber, statusPill, icon, segmented } from '../lib/ui.js';
import { morphChips, pop, glow } from '../lib/motion.js';
import { LineChart } from '../lib/charts.js';
import { BPETrainer, bpeEncode, splitWords, mergePair } from '../lib/bpe.js';
import { SAMPLES, loadSample } from '../lib/data.js';
import { state } from '../state.js';
import { load, save } from '../lib/store.js';
import { llm, MODELS, loadTokenizer, tokenText } from '../real/llm.js';

export const meta = {
  id: 'tokenizers',
  part: 1,
  title: 'How tokenizers work',
  promise: 'See why LLMs cut text into word pieces, then build a tokenizer yourself.',
  minutes: 6,
};

const TRAIN_CHARS = 100_000; // learn from the first 100 KB, so it stays quick
const MAX_MERGES = 300;
const SENTENCE = 'The cat sat on the mat. The happy cat ate the rat!'; // BPE can glue 7 pairs in it
const EXAMPLES = [
  ['strawberry', 'How many r\'s are in strawberry?'],
  ['Numbers', '1234567890 + 98765 = 1333255 655'],
  ['French', 'Bonjour, comment ça va aujourd\'hui ?'],
  ['Code', 'function add(a, b) {\n  return a + b;\n}'],
  ['Emoji', 'Strawberries cost $12.50 at the café 🍓'],
];

// BPE learns from the sentence in the first lab (a quick demo: it runs out of pairs after a
// few merges) or from a bigger text: the café handbook, or your own once you've picked one.
let learnFrom = 'sentence'; // 'sentence' | 'big'
// The bigger text's learner survives leaving the chapter, so your merges are still there when
// you come back. After a reload, the saved number of merges is replayed.
let saved = null; // { key, text, bpe }
let realLoaded = Boolean(load('real-tokenizer'));

function visible(text) {
  return text.replace(/ /g, '␣').replace(/\n/g, '↵').replace(/\t/g, '⇥');
}

function chip(text, attrs = {}) {
  return h('span', { class: 'tok', ...attrs, style: { background: chipColor(text) } }, visible(text));
}

function chips(pieces, ids = null) {
  return h('div', { class: 'tokens' }, pieces.map((p, i) =>
    h('span', { class: 'tok', style: { background: chipColor(p) } }, h('span', {}, visible(p)), ids ? h('span', { class: 'id' }, ids[i]) : null)));
}

export function render(root) {
  let alive = true;

  // ---- step 1: characters vs words
  const sentence = h('textarea', { rows: 4, id: 'cut-input' }, SENTENCE);
  const cuts = h('div', { class: 'compare-rows' });
  const fewer = (n, of) => (of && n < of ? ` · ${Math.round((1 - n / of) * 100)}% fewer than characters` : '');
  function renderCuts() {
    const text = sentence.value;
    const chars = [...text];
    const words = splitWords(text);
    clear(cuts).append(
      h('div', {},
        h('h3', {}, h('span', {}, 'One token per character'), h('b', {}, `${chars.length} tokens`)), chips(chars),
        h('p', { class: 'muted small' }, 'A small vocabulary (about 100 characters), and no word is ever unknown. But the text gets long, and one letter means very little.')),
      h('div', {},
        h('h3', {}, h('span', {}, 'One token per word'), h('b', {}, `${words.length} tokens${fewer(words.length, chars.length)}`)), chips(words),
        h('p', { class: 'muted small' }, 'Short, and each token means something. But the vocabulary would need every word, name, number and typo ever written: millions. A word it never saw would have no number at all.')));
  }

  // ---- step 2: build a BPE tokenizer
  const source = h('p', { class: 'muted small' });
  const latest = h('div', { 'aria-live': 'polite', style: { fontSize: '20px' } });
  const stats = h('div', { class: 'stats' });
  // Learning from a bigger text shows its opening, glued as you go, then the sentence: new text it never saw.
  const passageView = h('div', { class: 'compare-rows', style: { marginBottom: '14px' } });
  const sentenceView = h('div', { class: 'compare-rows', 'aria-live': 'polite', style: { marginBottom: '14px' } });
  const picker = h('div', { style: { marginBottom: '8px' } });
  const bigName = state.data ? 'your text' : 'the café handbook';
  const learned = h('div', { class: 'tokens', 'aria-label': 'Tokens learned so far, in order' });
  const vocabTable = h('div', { class: 'table-scroll' });
  const bpeStatus = h('span');
  const chart = new LineChart({
    height: 200,
    xLabel: 'pairs glued so far',
    formatX: (x) => fmtInt(x),
    formatY: (y) => (y >= 10000 ? `${Math.round(y / 1000)}k` : fmtInt(y)),
  });
  const buttons = h('div', { class: 'row' });
  let bpe = null;
  let target = 0;
  let busy = false;
  let finished = false;
  let replaying = false; // redoing saved merges after a reload: no gluing animation

  function mergeMore(n) {
    if (!bpe) return;
    target = Math.min(MAX_MERGES, bpe.merges.length + n);
    if (!busy) pump();
  }

  // Do the merges a few at a time, so the page stays responsive.
  function pump() {
    busy = true;
    const start = performance.now();
    while (alive && bpe.merges.length < target && performance.now() - start < 30) {
      if (!bpe.step()) {
        finished = true;
        target = bpe.merges.length;
      }
    }
    renderBPE(!replaying);
    if (alive && bpe.merges.length < target) {
      setTimeout(pump, 0);
      return;
    }
    busy = false;
    replaying = false;
    if (bpe === saved?.bpe) save('bpe', { key: saved.key, merges: bpe.merges.length });
  }

  let shown = null; // the numbers on screen, so the stats can roll from them
  let lastShown = null;
  function renderBPE(animate = false) {
    const m = bpe.merges;
    const last = m[m.length - 1];
    const tokens = last ? last.tokens : bpe.startTokens;
    const isNew = Boolean(last) && last !== lastShown;
    lastShown = last;
    if (last) {
      const fused = chip(last.a + last.b);
      clear(latest).append(h('div', { class: 'output-label' }, `Merge ${m.length}: the most common pair right now`),
        h('div', { class: 'tokens', style: { alignItems: 'center', gap: '8px', fontSize: '18px' } },
          chip(last.a), '+', chip(last.b), '→', fused,
          h('span', { class: 'muted small', style: { fontFamily: 'var(--sans)' } }, `appeared side by side ${fmtInt(last.count)} times · new token, id ${bpe.chars + m.length - 1}`)));
      if (isNew && animate) {
        pop(fused, 1.3);
        glow(fused);
      }
    } else {
      clear(latest).append(h('div', { class: 'output-label' }, 'Most common pair'), h('span', { class: 'muted' }, 'Nothing glued yet: every character is its own token. Press "Glue the most common pair".'));
    }
    const vocab = bpe.chars + m.length;
    const ratio = bpe.startTokens / tokens;
    const from = shown || { vocab, tokens, ratio };
    const whole = (v) => fmtInt(Math.round(v));
    clear(stats).append(
      rollingStat(from.vocab, vocab, whole, `tokens in the vocabulary (${bpe.chars} characters + ${m.length} glued)`),
      rollingStat(from.tokens, tokens, whole, `tokens to write the text (was ${fmtInt(bpe.startTokens)})`),
      rollingStat(from.ratio, ratio, (v) => v.toFixed(2), 'characters per token'));
    shown = { vocab, tokens, ratio };
    bpeStatus.replaceChildren(statusPill(finished || m.length >= MAX_MERGES ? 'done' : m.length ? 'paused' : 'idle', `${m.length} of up to ${MAX_MERGES} merges`));
    clear(buttons).append(...[
      h('button', { class: 'primary', disabled: finished || m.length >= MAX_MERGES, onclick: () => mergeMore(1) }, 'Glue the most common pair'),
      h('button', { disabled: finished || m.length >= MAX_MERGES, onclick: () => mergeMore(10) }, 'Glue 10 pairs'),
      h('button', { disabled: finished || m.length >= MAX_MERGES, onclick: () => mergeMore(100) }, 'Glue 100 pairs'),
      h('button', { disabled: !m.length, onclick: reset }, 'Start over'),
    ].filter(Boolean));
    if (finished && learnFrom === 'sentence') {
      buttons.append(h('p', { class: 'muted small', style: { flexBasis: '100%', margin: 0 } },
        'No pair appears twice any more, so there\'s nothing left to glue. One sentence is too little text: a real tokenizer learns from billions of words. ',
        h('button', { class: 'small', onclick: () => useText('big') }, `Learn from ${bigName} instead`)));
    } else if (finished) {
      buttons.append(h('span', { class: 'muted small' }, 'No pair appears twice any more: nothing left to glue.'));
    }
    clear(learned).append(...m.map((x, i) => tipOn(chip(x.a + x.b, { 'aria-label': `token id ${bpe.chars + i}: ${visible(x.a)} plus ${visible(x.b)}, seen ${fmtInt(x.count)} times` }),
      () => `Id ${bpe.chars + i}: "${visible(x.a)}" + "${visible(x.b)}", seen ${fmtInt(x.count)} times`)));
    if (!m.length) learned.append(h('span', { class: 'muted small' }, 'New tokens will appear here.'));
    renderVocab(isNew);
    if (isNew && animate) pop(learned.lastElementChild, 1.3);
    chart.setData({ series: [{ name: 'Tokens to write the text', color: '--series-1', points: [[0, bpe.startTokens], ...m.map((x, i) => [i + 1, x.tokens])] }] });
    renderSentence(animate);
  }

  // With animate, glued pieces visibly slide together into one chip.
  function renderSentence(animate = false) {
    if (!bpe) return;
    const ids = idsOf();
    const big = learnFrom === 'big';
    passageView.hidden = !big;
    if (big) cutInto(passageView, opening(saved.text), `The start of ${bigName}`, ids, animate);
    const unknown = cutInto(sentenceView, sentence.value, big ? 'Text it never learned from: the sentence above' : 'The sentence, cut with the tokens learned so far', ids, animate);
    sentenceView.append(h('p', { class: 'muted small', style: { margin: 0 } }, 'The number under each token is its id, from the vocabulary below. These ids are all the model ever receives.',
      unknown ? ' "?" marks a character the tokenizer never saw in the text it learned from: it has no id.' : ''));
  }

  // Cut text with the merges so far and show each token with its id. With animate, glued pieces
  // visibly slide together into one chip. Says whether any piece has no id.
  function cutInto(view, text, title, ids, animate) {
    const pieces = bpeEncode(text, bpe.merges);
    const draw = () => {
      let offset = 0;
      clear(view).append(
        h('h3', {}, h('span', {}, title), h('b', {}, `${pieces.length} tokens${fewer(pieces.length, [...text].length)}`)),
        h('div', { class: 'tokens' }, pieces.map((p) => {
          const el = h('span', { class: 'tok', 'data-start': offset, 'data-end': offset + p.length, style: { background: chipColor(p) } },
            h('span', {}, visible(p)), h('span', { class: 'id' }, ids.get(p) ?? '?'));
          offset += p.length;
          return el;
        })));
    };
    if (animate) morphChips(view, draw);
    else draw();
    return pieces.some((p) => !ids.has(p));
  }

  // The first 200 or so characters of a text, ending at a space or line break.
  function opening(text) {
    const cut = text.slice(0, 200);
    const end = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
    return end > 100 ? cut.slice(0, end) : cut;
  }

  // Every token and its id: the characters first (ids 0, 1, 2… in sorted order), then each glued pair.
  function idsOf() {
    const ids = new Map();
    bpe.alphabet.forEach((c, i) => ids.set(c, i));
    bpe.merges.forEach(({ a, b }, i) => { if (!ids.has(a + b)) ids.set(a + b, bpe.chars + i); });
    return ids;
  }

  // The vocabulary as a table, highest id first: the newest token is the highlighted top row,
  // so you never have to scroll to find it. The characters (the lowest ids) come last.
  function renderVocab(isNew) {
    const m = bpe.merges;
    const glued = m.map((x, i) => h('tr', { class: i === m.length - 1 ? 'is-new' : '' },
      h('td', {}, bpe.chars + i),
      h('td', { class: 'mono' }, visible(x.a + x.b)),
      h('td', { class: 'mono' }, `${visible(x.a)} + ${visible(x.b)}`),
      h('td', {}, fmtInt(x.count))));
    const characters = bpe.alphabet.map((c, i) => h('tr', {},
      h('td', {}, i), h('td', { class: 'mono' }, visible(c)), h('td', { class: 'muted' }, 'a character'), h('td', { class: 'muted' }, '–')));
    clear(vocabTable).append(h('table', { class: 'data-table vocab-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Id'), h('th', {}, 'Token'), h('th', {}, 'Made from'), h('th', {}, 'Times seen'))),
      h('tbody', {}, glued.reverse(), characters.reverse())));
    if (isNew) vocabTable.scrollTop = 0;
  }

  function reset() {
    bpe = new BPETrainer(learnFrom === 'sentence' ? sentence.value : saved.text);
    if (learnFrom === 'big') {
      saved.bpe = bpe;
      save('bpe', { key: saved.key, merges: 0 });
    }
    shown = null;
    finished = false;
    target = 0;
    renderBPE();
  }

  function useText(which) {
    learnFrom = which;
    picker.replaceChildren(h('span', { class: 'field-label' }, 'Learn from'),
      segmented([['sentence', 'The sentence above'], ['big', state.data ? 'Your text' : 'Café handbook']], learnFrom, useText, { label: 'Text to learn from' }));
    shown = null;
    startBPE();
  }

  async function startBPE() {
    finished = false;
    if (learnFrom === 'sentence') {
      bpe = new BPETrainer(sentence.value);
      target = 0;
      source.textContent = 'Learning from the sentence in the lab above. Below, you\'ll see each glued pair join up in it.';
      renderBPE();
      return;
    }
    let text;
    let label;
    if (state.data) {
      text = state.data.text.slice(0, TRAIN_CHARS);
      label = state.data.text.length > TRAIN_CHARS
        ? `Learning from the first ${fmtInt(TRAIN_CHARS)} characters of your text, ${state.data.name}.`
        : `Learning from your text, ${state.data.name}.`;
    } else {
      const cafe = SAMPLES.find((s) => s.id === 'cafe');
      source.textContent = 'Loading a sample text to learn from…';
      try {
        text = (await loadSample(cafe)).text;
      } catch (err) {
        source.replaceChildren(h('span', { class: 'error' }, `Couldn't load the sample text: ${err.message}`));
        return;
      }
      label = `Learning from a small sample, the ${cafe.title.toLowerCase()}. Pick your own text in chapter ${chapterNumber('data')}, then come back: the tokens depend on the text a tokenizer learns from.`;
    }
    if (!alive || learnFrom !== 'big') return; // left, or went back to the sentence while it loaded
    const key = `${state.data?.name || 'cafe'}:${text.length}`;
    if (saved?.key !== key) saved = { key, text, bpe: new BPETrainer(text) };
    bpe = saved.bpe;
    finished = false;
    target = bpe.merges.length;
    source.textContent = `${label} Below, you'll see its opening glued pair by pair, then the sentence from the lab above, which it never learned from.`;
    renderBPE();
    const stored = load('bpe');
    if (stored?.key === key && stored.merges > bpe.merges.length) {
      replaying = true;
      mergeMore(stored.merges - bpe.merges.length);
    }
  }

  // ---- step 3: a real tokenizer
  const info = llm.modelInfo || MODELS[0];
  const realBox = h('div');
  const realInput = h('textarea', { rows: 4, 'aria-label': `Text for the ${info.name} tokenizer` }, EXAMPLES[0][1]);
  const realOutput = h('div', { style: { marginTop: '12px' } });
  const realStats = h('div', { class: 'stats' });
  let realTokenizer = null;

  function renderReal() {
    if (!realTokenizer) return;
    const text = realInput.value;
    const ids = Array.from(realTokenizer(text, { add_special_tokens: false }).input_ids.data, Number);
    clear(realOutput).append(chips(ids.map((id) => tokenText(realTokenizer, id)), ids));
    const chars = [...text].length;
    clear(realStats).append(
      stat(fmtInt(chars), 'characters'),
      stat(fmtInt(ids.length), `tokens for ${info.name}`),
      stat(ids.length ? (chars / ids.length).toFixed(1) : '–', 'characters per token'));
  }
  realInput.addEventListener('input', debounce(renderReal, 120));

  function showRealTokenizer() {
    clear(realBox).append(
      realInput,
      h('div', { class: 'row', style: { marginTop: '8px' } },
        EXAMPLES.map(([label, text]) => h('button', { class: 'small', onclick: () => { realInput.value = text; renderReal(); } }, label)),
        state.data ? h('button', { class: 'small', onclick: () => { realInput.value = state.data.text.slice(0, 400); renderReal(); } }, 'Your text') : null),
      realOutput, realStats,
      h('p', { class: 'muted small' }, 'The small number under each token is its id. ␣ marks a space and ↵ a line break. A word usually carries the space before it: " the" and "the" are different tokens. Emoji and rare characters can be split into byte-sized pieces that don\'t display on their own.'));
    renderReal();
  }

  const loadButton = () => h('button', { class: 'primary', onclick: loadReal }, icon('download'), `Download the ${info.name} tokenizer (about 2 MB)`);
  async function loadReal() {
    clear(realBox).append(h('p', { class: 'muted', role: 'status' }, statusPill('running', 'Downloading'), ` the ${info.name} tokenizer from Hugging Face (about 2 MB)…`));
    try {
      realTokenizer = await loadTokenizer(info);
      realLoaded = true;
      save('real-tokenizer', true);
      if (alive) showRealTokenizer();
    } catch (err) {
      if (!alive) return;
      clear(realBox).append(h('div', { class: 'error error-box', role: 'alert' },
        h('span', {}, `Couldn't download the tokenizer: ${err.message}. Check your internet connection.`),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: loadReal }, icon('restart'), 'Try again'))));
    }
  }

  realBox.append(loadButton());

  sentence.addEventListener('input', debounce(() => {
    renderCuts();
    if (learnFrom === 'sentence') startBPE(); // a new sentence: learn again from scratch
    else renderSentence();
  }, 120));

  root.append(
    bigIdea('Single characters make text very long. Whole words need an impossibly big vocabulary. Real LLMs use something in between: common words as one token, rare words split into pieces. A ', term('tokenizer'), ' learns those pieces by repeatedly gluing together the pair of neighbors that appears most often.'),
    section('Two simple ways to cut text, and their problems',
      lab('Cut a sentence into tokens',
        h('label', { class: 'field-label', for: 'cut-input' }, 'A sentence (edit it)'),
        sentence,
        h('div', { style: { marginTop: '16px' } }, cuts))),
    section('Build a tokenizer: glue the most common pair',
      h('p', {}, 'This recipe is called ', term('bpe', 'Byte Pair Encoding'), ' (BPE), and real LLMs use it. Start with single characters, glue the most common pair into one new token, and repeat. It runs here, in this page. Try it on the sentence above first, then on a longer text.'),
      lab({ title: 'Your BPE tokenizer', status: bpeStatus },
        picker, source, buttons,
        h('div', { style: { margin: '14px 0' }, 'aria-live': 'polite' }, latest),
        passageView,
        sentenceView,
        stats,
        h('div', { class: 'output-label' }, 'The new tokens, in the order they were learned'),
        learned,
        h('div', { class: 'output-label', style: { marginTop: '18px' } }, 'The vocabulary: every token and its id'),
        vocabTable,
        h('div', { class: 'output-label', style: { marginTop: '18px' } }, 'Tokens needed to write the whole text'),
        chart.el,
        h('p', { class: 'chart-help' }, 'Each glued pair adds one token to the vocabulary and makes the text shorter. The first pairs save a lot; later ones only a little.'),
        tryThis(
          `Learn from ${bigName} and press "Glue 100 pairs". Which whole words became a single token?`,
          'Then type a rare word, or your name, in the first lab. See how it gets split into pieces the tokenizer already knows.',
          'Notice that the space usually sticks to the start of a word, like "␣the". Real tokenizers do the same.',
        )),
      codeBlock('Show me the code: BPE', BPETrainer, mergePair, bpeEncode)),
    section('A real tokenizer',
      h('p', {}, `${info.name}, a real LLM you'll run in Part 3, learned its ${fmtInt(info.vocab)}-token vocabulary with the same recipe, on a huge pile of text. Unlike your BPE above, it isn't built here: it's downloaded, ready-made.`),
      lab({ title: `Real tokenizer: ${info.name} (downloaded)` },
        realBox,
        tryThis('Compare the English and French examples: which needs more tokens per word?', 'Type a number with many digits: how does it get chopped up?')),
      misconception('the model sees the letters you typed.', 'it sees token ids. In the strawberry example it gets a few chunks and must remember how each is spelled. That\'s why letter-counting questions trip up even big models.')),
    section('What your own model will use',
      h('p', {}, 'To keep your model small enough to train in your browser in a few minutes, it uses one token per character: just a few dozen tokens. Real LLMs use word pieces, but everything else works the same way.'),
      note('Your model needs text to learn from, so pick it next. ',
        chapterLink('data', 'Pick your text →'))),
  );
  renderCuts();
  useText(learnFrom);
  if (realLoaded || (llm.tokenizer && llm.modelInfo?.id === info.id)) loadReal();
  return () => {
    alive = false;
  };
}
