// The whole machine: build your GPT block by block (drag or click each block
// into place), or see it all at once, then choose its size. Every block explains
// itself in one line, with more and a small picture made from your own text on request.
import { h, clear, showChar, chipColor, pct, fmtInt, debounce } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, segmented, chapterNumber, announce, confirmDialog } from '../lib/ui.js';
import { barList, shadeDiverging } from '../lib/charts.js';
import { flyFrom, reducedMotion } from '../lib/motion.js';
import { topK } from '../lib/sampling.js';
import { countParams } from '../gpt/model.js';
import { state, on, PRESETS, startTraining, setConfig, snippet } from '../state.js';
import { load, save } from '../lib/store.js';

export const meta = {
  id: 'machine',
  part: 2,
  title: 'The whole machine',
  promise: 'Put your GPT together block by block, then choose its size.',
  minutes: 6,
};

const ORDER = ['input', 'embed', 'attention', 'mlp', 'residual', 'output', 'softmax'];
const STRIP = 12; // numbers drawn per list; the real lists are longer

// For each block: what it's called, the question asked when it's next, why it
// can't go in any earlier (all wrong picks are too early), one line on what it
// does, and more for those who want it. `ex` is the example: your text and model size.
const BLOCKS = {
  input: {
    title: 'Your text, as token ids',
    sub: 'one number per character',
    ask: 'Every model starts in the same place. Which block comes first?',
    short: () => 'Your text comes in as numbers, one token id per character, as in Part 1.',
    more: (ex) => `The model reads up to ${ex.cfg.blockSize} characters at a time: that's its context window. For "${ex.word}":`,
    picture: idsPicture,
  },
  embed: {
    title: 'Embedding',
    sub: 'token embedding + position embedding',
    ask: 'An id is only a label: 7 isn\'t "more" than 3. What turns each id into numbers the model can calculate with?',
    early: 'An embedding is looked up by token id, so the ids have to come in first.',
    short: () => 'Each id picks a row from a table of numbers: a list that stands for that character. A second table adds the character\'s position.',
    more: (ex) => `Each list has ${ex.cfg.nEmbd} numbers. The position matters because attention on its own can't tell first from last. From here on, every character is a list of numbers, not a letter. For "${ex.word}":`,
    picture: embedPicture,
  },
  attention: {
    title: 'Attention',
    sub: 'look back at earlier characters',
    ask: 'Each character now has its own list of numbers, but knows nothing about its neighbors. What lets it look back?',
    early: 'Attention compares the characters\' lists of numbers, and the characters don\'t have lists yet.',
    short: () => 'Each character looks back at the earlier ones and mixes in what it finds useful.',
    more: (ex) => `It's the weighted average from chapter ${chapterNumber('transformer')}, with weights the model learns. Your model has ${ex.cfg.nHead} attention heads side by side, each free to look for something different, like the previous character or the start of the word. An example, for the last letter of "${ex.word}":`,
    picture: attentionPicture,
  },
  mlp: {
    title: 'MLP (thinking step)',
    sub: 'process each position',
    ask: 'Attention gathered information from earlier characters. What works on what was gathered?',
    early: 'The MLP works on what attention gathered, and nothing has been gathered yet.',
    short: () => 'A small network works on each character\'s list on its own, using what attention gathered.',
    more: (ex) => `MLP stands for multi-layer perceptron, a small neural network. It stretches each list from ${ex.cfg.nEmbd} numbers to ${4 * ex.cfg.nEmbd}, then squeezes it back. Attention moves information between characters; the MLP works on each character alone. Much of what a model "knows" is stored here.`,
    picture: mlpPicture,
  },
  residual: {
    title: 'Add & normalize',
    sub: 'add the result back in, normalize',
    ask: 'One more piece lets the model stack many layers without falling apart. Which block?',
    early: 'Add & normalize goes around attention and the MLP, so they have to be in place first.',
    short: (ex) => `Each step adds its result to what was already there, and the numbers are rescaled to a steady range. That completes one layer (the dashed box). ${ex.cfg.nLayer === 1 ? 'Your model has just one.' : `Your model stacks ${ex.cfg.nLayer} of them.`}`,
    more: () => 'Adding instead of replacing (a "residual connection") means each step only adds a small correction, so nothing earlier is lost. Rescaling ("normalizing") keeps the numbers from growing out of control as layers pile up. An example with 8 numbers:',
    picture: residualPicture,
  },
  output: {
    title: 'Output scores',
    sub: 'one score per character',
    ask: 'After the last layer, each position holds a list of numbers. What turns that into a guess about the next character?',
    early: 'Scores come at the very end, after the layers have done their work.',
    short: (ex) => `The final list of numbers becomes one score for each of the ${ex.tok.size} characters in your vocabulary.`,
    more: (ex) => `Each score says how well the final list matches that character: higher means more likely. Example scores for the character after "${ex.word}", the top 6, borrowed from the counting model to keep it simple:`,
    picture: outputPicture,
  },
  softmax: {
    title: 'Softmax → probabilities',
    sub: 'the next-character die',
    ask: 'Scores can be any number, even below zero. What turns them into chances that add up to 100%?',
    early: 'Softmax turns scores into probabilities, and there are no scores yet.',
    short: () => 'The scores become probabilities that add up to 100%, like a row of the counting model. Then the sampler rolls the die.',
    more: () => 'Softmax makes every score positive (e to the power of the score), then divides each by the total. The same example:',
    picture: softmaxPicture,
  },
};

// Kept when you leave the chapter or reload, so a half-built machine is still there when you come back.
const kept = load('machine');
let placed = kept?.placed ?? 0;
let mode = kept?.mode ?? 'build';
let trayOrder = kept?.trayOrder ?? shuffled();

function remember() {
  save('machine', { placed, mode, trayOrder });
}

function shuffled() {
  const keys = [...ORDER];
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  return keys.join() === ORDER.join() ? keys.reverse() : keys;
}

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok, bigram } = state;
  // The size chosen in step 2. The machine in step 1 follows it.
  const draft = { ...state.gpt.config };
  const mach = machine({ tok, bigram, config: () => draft });
  const knobLine = h('div', { class: 'knob-text' });
  const paramLine = h('div');
  const OPTIONS = {
    nLayer: [1, 2, 3, 4, 6],
    nHead: [1, 2, 4, 8],
    nEmbd: [16, 32, 48, 64, 96, 128],
    blockSize: [8, 16, 32, 64, 128],
  };
  const KNOB_NAMES = {
    nLayer: ['layers', 'Fewer layers', 'More layers'],
    nHead: ['attention heads', 'Fewer heads', 'More heads'],
    nEmbd: ['numbers per character', 'Fewer numbers per character', 'More numbers per character'],
    blockSize: ['characters of context', 'Shorter context', 'Longer context'],
  };
  const knob = (key) => {
    const list = OPTIONS[key];
    const i = list.indexOf(draft[key]);
    const move = (d) => {
      const j = Math.max(0, Math.min(list.length - 1, list.indexOf(draft[key]) + d));
      draft[key] = list[j];
      renderKnobs();
      // keep focus on the same button after the redraw
      knobLine.querySelector(`[data-knob="${key}${d}"]`)?.focus();
      announce(`${draft[key]} ${KNOB_NAMES[key][0]}`);
    };
    const [what, less, more] = KNOB_NAMES[key];
    return h('span', { class: 'knob', role: 'group', 'aria-label': `${what}: ${draft[key]}` },
      h('button', { type: 'button', 'aria-label': less, 'data-knob': `${key}-1`, disabled: i <= 0, onclick: () => move(-1) }, '−'),
      h('b', {}, draft[key]),
      h('button', { type: 'button', 'aria-label': more, 'data-knob': `${key}1`, disabled: i >= list.length - 1, onclick: () => move(1) }, '+'));
  };
  function renderKnobs() {
    mach.setLayers(draft.nLayer);
    if (draft.nEmbd % draft.nHead) draft.nHead = OPTIONS.nHead.filter((n) => draft.nEmbd % n === 0).pop();
    clear(knobLine).append(
      'Your model stacks ', knob('nLayer'), ' layers, each with ', knob('nHead'), ' attention heads. ',
      'Each character is described by ', knob('nEmbd'), ' numbers, and the model can see the last ', knob('blockSize'), ' characters.');
    const V = tok.size;
    const params = countParams({ ...draft, vocabSize: V });
    const current = state.gpt.config;
    const cost = (c) => (12 * c.nLayer * c.nEmbd * c.nEmbd + c.nEmbd * V + c.nLayer * c.blockSize * c.nEmbd) * c.blockSize;
    const ms = state.gpt.msPerStep ? state.gpt.msPerStep * (cost(draft) / cost(current)) : null;
    const same = JSON.stringify(draft) === JSON.stringify({ ...draft, ...current });
    const untrained = state.gpt.status === 'idle';
    const useSize = () => {
      setConfig(draft);
      renderKnobs();
    };
    const restart = async () => {
      const ok = await confirmDialog({
        title: 'Restart training with this size?',
        body: [`Your current GPT has trained ${fmtInt(state.gpt.step)} steps. A new size means new random numbers: that training is thrown away, and the new model starts from scratch.`],
        confirm: 'Restart with the new size',
        cancel: 'Keep the current model',
      });
      if (ok) startTraining({ config: { ...draft } });
    };
    clear(paramLine).append(
      h('p', {}, h('span', { class: 'param-count' }, fmtInt(params)), ' adjustable numbers (', term('parameter', 'parameters'), `). The counting table had ${fmtInt(V * V)}.`),
      ms ? h('p', { class: 'muted small' }, `Estimated from your current model's measured speed on this device: about ${ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`} per training step${ms > 400 ? ' (slow, expect a long wait)' : ''}. More layers, wider lists and longer context all cost time.`)
        : h('p', { class: 'muted small' }, 'More layers, wider lists and longer context make each training step slower. Once you train, a time estimate appears here.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: same, onclick: () => (untrained ? useSize() : restart()) },
          same ? (untrained ? 'This is the size your GPT will have' : 'This is the model training now') : (untrained ? 'Use this size' : 'Restart training with this size')),
        ...Object.entries(PRESETS).map(([, p]) => h('button', {
          type: 'button',
          'aria-label': `${p.name} preset: ${p.nLayer} layers, ${p.nHead} heads, ${p.nEmbd} numbers, ${p.blockSize} characters of context`,
          onclick: () => {
            Object.assign(draft, { nLayer: p.nLayer, nHead: p.nHead, nEmbd: p.nEmbd, blockSize: p.blockSize });
            renderKnobs();
          },
        }, p.name))),
      h('p', { class: 'muted small' }, untrained
        ? `You'll train your GPT in chapter ${chapterNumber('training')}, at the size chosen here.`
        : 'Restarting throws away what your current GPT learned and starts from random numbers again.'));
  }


  root.append(
    bigIdea('Attention is one block of your GPT. A handful of others turn each character into numbers, work on what attention gathered, and turn the result into a guess for the next character. Put them in order yourself, then choose how big your GPT will be.'),
    section('Put the blocks in order',
      lab('Build the machine', mach.el)),
    section('Turn the knobs',
      lab('Choose your GPT\'s size',
        knobLine, paramLine,
        tryThis(`Give it 1 layer and 1 head and train it. Then try 3 layers. Compare the final loss in chapter ${chapterNumber('training')}.`, 'Shrink what it can see to 8 characters. It learns spelling, but loses track of anything longer.')),
      h('p', {}, 'The last knob is the ', term('context', 'context window'), ': anything further back is invisible to the model, no matter how important. Real LLMs see thousands to millions of tokens. That limit is why chatbots "forget" the start of very long chats, and why Part 4 has to pick out only the relevant parts of your file.')),
  );

  renderKnobs();
  // training updates the time estimate; don't redraw under a focused control
  return on('gpt', debounce(() => {
    if (!knobLine.contains(document.activeElement) && !paramLine.contains(document.activeElement)) renderKnobs();
  }, 500));
}

function machine({ tok, bigram, config }) {
  const sample = snippet(80);
  const word = sample.match(/\b[A-Za-z]{3,6}\b/)?.[0] || sample.trim().slice(0, 5) || tok.chars.slice(0, 4).join('');
  const base = { tok, bigram, word, ids: Array.from(tok.encode(word)) };
  let selected = null;
  let moreOpen = false; // once someone opens "Show me more", keep it open for the next blocks
  let dragged = false; // a drag just ended: ignore the click that follows it

  const repeatLabel = h('span', { class: 'repeat-label' });
  const diagram = h('div', { class: 'diagram' });
  const slot = h('div', { class: 'slot' }, 'Drop the next block here');
  const question = h('div');
  const tray = h('div', { class: 'tray', role: 'group', 'aria-label': 'Blocks to place' });
  const hint = h('div', { 'aria-live': 'polite' });
  const explain = h('div', { class: 'machine-explain', 'aria-live': 'polite' });
  const el = h('div', {},
    segmented([['build', 'Build it block by block'], ['full', 'Show the whole machine']], mode, (m) => {
      mode = m;
      if (mode === 'build' && ORDER.indexOf(selected) >= placed) selected = null; // don't explain blocks not built yet
      remember();
      renderAll();
    }),
    h('div', { class: 'machine' }, diagram, h('div', { class: 'machine-panel' }, question, tray, hint, explain)));

  const arrow = () => h('div', { class: 'arrow' }, '↓');

  function block(key) {
    return h('button', { type: 'button', class: `block${key === selected ? ' on' : ''}`, 'data-key': key, onclick: () => select(key) },
      BLOCKS[key].title, h('small', {}, BLOCKS[key].sub));
  }

  // The blocks placed so far, then the open slot. Once "Add & normalize" is in,
  // attention and the MLP get wrapped in the dashed layer box.
  function renderDiagram(fresh = null) {
    const n = mode === 'full' ? ORDER.length : placed;
    const has = (key) => ORDER.indexOf(key) < n;
    const piece = (key) => (has(key) ? block(key) : key === ORDER[n] ? slot : null);
    const nodes = [];
    const push = (node) => {
      if (!node) return;
      if (nodes.length) nodes.push(arrow());
      nodes.push(node);
    };
    push(piece('input'));
    push(piece('embed'));
    if (has('residual')) {
      push(h('div', { class: `repeat${fresh === 'residual' ? ' fresh' : ''}` }, repeatLabel,
        block('attention'), arrow(), block('residual'), arrow(), block('mlp'), arrow(), block('residual')));
    } else {
      push(piece('attention'));
      push(piece('mlp'));
      push(piece('residual'));
    }
    push(piece('output'));
    push(piece('softmax'));
    diagram.replaceChildren(...nodes);
  }

  function renderPanel() {
    clear(question);
    clear(tray);
    clear(hint);
    tray.hidden = mode === 'full' || placed === ORDER.length;
    if (mode === 'build' && placed < ORDER.length) {
      question.append(h('div', { class: 'machine-count' }, `Block ${placed + 1} of ${ORDER.length}`,
        h('span', { class: 'progress', role: 'progressbar', 'aria-label': 'Blocks placed', 'aria-valuemin': 0, 'aria-valuemax': ORDER.length, 'aria-valuenow': placed },
          h('span', { style: { width: `${(placed / ORDER.length) * 100}%` } }))),
        h('p', { class: 'machine-ask' }, BLOCKS[ORDER[placed]].ask));
      tray.append(...trayOrder.filter((key) => ORDER.indexOf(key) >= placed).map(trayBlock));
    } else if (mode === 'build') {
      question.append(h('p', { class: 'machine-done' }, h('b', {}, 'That\'s the whole machine. '),
        'Bigger GPTs are built from the same blocks, with more and wider layers: the smallest GPT-2 stacks the dashed box 12 times.'),
      h('button', { class: 'small', onclick: restart }, 'Build it again'));
    }
    renderExplain();
  }

  function renderExplain() {
    clear(explain);
    if (!selected) {
      explain.append(h('p', { class: 'muted small' }, mode === 'build'
        ? 'Click or tap a block below to place it in the dashed slot (dragging works too). If it doesn\'t fit there yet, you\'ll see why.'
        : 'Click any block to see what it does.'));
      return;
    }
    const b = BLOCKS[selected];
    const ex = { ...base, cfg: config() };
    const more = h('details', { class: 'more', open: moreOpen },
      h('summary', {}, 'Show me more'),
      h('p', {}, b.more(ex)),
      h('div', { class: 'picture' }, b.picture(ex)));
    more.addEventListener('toggle', () => {
      moreOpen = more.open;
    });
    explain.append(h('b', {}, b.title), h('p', {}, b.short(ex)), more);
  }

  function renderAll() {
    renderDiagram();
    renderPanel();
  }

  function select(key) {
    selected = key;
    diagram.querySelectorAll('.block').forEach((b) => b.classList.toggle('on', b.dataset.key === key));
    renderExplain();
  }

  function restart() {
    placed = 0;
    trayOrder = shuffled();
    selected = null;
    remember();
    renderAll();
  }

  function trayBlock(key) {
    const el = h('button', {
      type: 'button',
      class: 'block',
      'data-key': key,
      onclick: (e) => {
        if (dragged) return;
        place(key, el, e.detail === 0); // detail 0: pressed with the keyboard, not clicked
      },
    }, BLOCKS[key].title, h('small', {}, BLOCKS[key].sub));
    el.addEventListener('pointerdown', (e) => drag(e, key, el));
    return el;
  }

  // `from` is where the block flies from: the tray button, or the copy being dragged.
  function place(key, from, byKeyboard = false) {
    const origin = tray.querySelector(`[data-key="${key}"]`);
    const ghost = from === origin ? null : from;
    if (key !== ORDER[placed]) {
      if (ghost) sendBack(ghost, origin);
      shake(origin);
      hint.replaceChildren(h('div', { class: 'machine-hint' }, h('b', {}, `Not yet: ${BLOCKS[key].title}. `), BLOCKS[key].early));
      return;
    }
    placed++;
    announce(placed === ORDER.length ? 'That\'s the whole machine: all 7 blocks are in place.' : `${BLOCKS[key].title} placed. Block ${placed + 1} of ${ORDER.length} next.`);
    selected = key;
    remember();
    renderDiagram(key);
    flyFrom(from, diagram.querySelector(`[data-key="${key}"]`));
    if (ghost) ghost.remove();
    renderPanel();
    if (byKeyboard) (tray.querySelector('button') || question.querySelector('button'))?.focus();
  }

  // Drag with a mouse, pen or finger. Without a drag, the press is a plain click.
  function drag(e, key, el) {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let ghost = null;
    el.setPointerCapture(e.pointerId);
    const overSlot = (ev) => {
      const r = slot.getBoundingClientRect();
      const m = 28; // a forgiving target
      return ev.clientX > r.left - m && ev.clientX < r.right + m && ev.clientY > r.top - m && ev.clientY < r.bottom + m;
    };
    const move = (ev) => {
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      if (!ghost) {
        if (Math.hypot(dx, dy) < 6) return;
        const r = el.getBoundingClientRect();
        ghost = el.cloneNode(true);
        ghost.classList.add('drag-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        Object.assign(ghost.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, margin: '0', zIndex: '60', pointerEvents: 'none' });
        document.body.append(ghost);
        el.classList.add('lifted');
      }
      ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(-1.5deg)`;
      slot.classList.toggle('over', overSlot(ev));
    };
    const end = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      slot.classList.remove('over');
      if (!ghost) return;
      dragged = true;
      setTimeout(() => {
        dragged = false;
      });
      if (ev.type === 'pointerup' && overSlot(ev)) place(key, ghost);
      else sendBack(ghost, el);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  function sendBack(ghost, origin) {
    const done = () => {
      ghost.remove();
      origin?.classList.remove('lifted');
    };
    if (reducedMotion()) {
      done();
      return;
    }
    const anim = ghost.animate([{ transform: ghost.style.transform }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    anim.onfinish = done;
    anim.oncancel = done;
  }

  function shake(target) {
    if (!target) return;
    target.classList.add('wrong');
    setTimeout(() => target.classList.remove('wrong'), 700);
    if (!reducedMotion()) {
      target.animate([{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 380 });
    }
  }

  renderAll();
  return {
    el,
    setLayers(n) {
      repeatLabel.textContent = `× ${n} layer${n === 1 ? '' : 's'}`;
    },
  };
}

// ---------------------------------------------------------------------------
// The pictures behind "Show me more".
// ---------------------------------------------------------------------------

// A made-up list of numbers; the same seed always gives the same list.
function numbers(seed, scale = 1, n = STRIP) {
  let s = seed >>> 0;
  return Array.from({ length: n }, () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1) * scale;
  });
}

// A list of numbers as a row of colored cells: red above zero, blue below.
function strip(values) {
  return h('span', { class: 'strip', 'aria-hidden': 'true' }, values.map((v) => shadeDiverging(h('span'), v)));
}

const label = (text) => h('span', { class: 'picture-label' }, text);
const caption = (text) => h('p', { class: 'muted small' }, text);
const chip = (ex, id) => h('span', { class: 'tok', style: { background: chipColor(ex.tok.chars[id]) } }, showChar(ex.tok.chars[id]));

function svg(tag, attrs = {}, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

function idsPicture(ex) {
  return h('div', { class: 'tokens', style: { gap: '12px' } }, ex.ids.map((id) => h('span', { class: 'enc' }, chip(ex, id), h('span', { class: 'enc-id' }, id))));
}

function embedPicture(ex) {
  return h('div', {},
    h('div', { class: 'emb-rows' },
      label(''), label('this character'), label(''), label('its position'), label(''), label('goes in'),
      ex.ids.map((id, pos) => {
        const a = numbers(id + 1, 0.9);
        const b = numbers(1000 + pos, 0.5);
        return [chip(ex, id), strip(a), label('+'), strip(b), label('='), strip(a.map((v, i) => v + b[i]))];
      })),
    caption(`Each list really has ${ex.cfg.nEmbd} numbers: these are the first ${STRIP}. Red is above zero, blue below. They start out random, and training tunes them.`));
}

function attentionPicture(ex) {
  const chars = ex.ids.map((id) => showChar(ex.tok.chars[id]));
  const last = chars.length - 1;
  // made-up weights: mostly the previous character, some on the first, a little on the rest
  const raw = chars.map((_, j) => (j === last - 1 ? 4 : j === 0 ? 2 : 1));
  const total = raw.reduce((a, b) => a + b, 0);
  const cell = 40;
  const top = 26 + last * 13;
  const x = (j) => j * cell + cell / 2;
  const pic = svg('svg', { viewBox: `0 0 ${chars.length * cell} ${top + 46}`, width: chars.length * cell, role: 'img', 'aria-label': `Example: "${chars[last]}" looking back at the earlier characters` });
  chars.forEach((ch, j) => {
    const w = raw[j] / total;
    if (j < last) {
      pic.append(svg('path', {
        d: `M${x(last)} ${top - 6} Q${(x(last) + x(j)) / 2} ${top - 18 - (last - j) * 13} ${x(j)} ${top - 6}`,
        style: `fill:none;stroke:var(--series-2);stroke-linecap:round;stroke-width:${(1 + w * 16).toFixed(1)};opacity:${Math.min(1, 0.3 + w * 1.6).toFixed(2)}`,
      }));
    } else {
      pic.append(svg('rect', { x: x(j) - 14, y: top - 3, width: 28, height: 28, rx: 6, style: 'fill:none;stroke:var(--series-2);stroke-width:2' }));
    }
    pic.append(svg('text', { x: x(j), y: top + 17, 'text-anchor': 'middle', style: 'font:18px var(--mono);fill:var(--text)' }, ch));
    pic.append(svg('text', { x: x(j), y: top + 41, 'text-anchor': 'middle', style: 'font:11px var(--sans);fill:var(--text-secondary)' }, pct(w)));
  });
  return h('div', {}, pic,
    caption('A thicker line means that character counts more. These weights are made up: your GPT learns its own as it trains.'));
}

function mlpPicture(ex) {
  const C = ex.cfg.nEmbd;
  const cols = [[40, 4], [150, 8], [260, 4]];
  const ys = (n) => Array.from({ length: n }, (_, i) => 77 + (i - (n - 1) / 2) * (n === 8 ? 18 : 30));
  const pic = svg('svg', { viewBox: '0 0 300 186', width: 300, role: 'img', 'aria-label': `A small network: ${C} numbers in, ${4 * C} in the middle, ${C} out` });
  for (let c = 0; c < 2; c++) {
    for (const y1 of ys(cols[c][1])) {
      for (const y2 of ys(cols[c + 1][1])) {
        pic.append(svg('line', { x1: cols[c][0], y1, x2: cols[c + 1][0], y2, style: 'stroke:var(--border-strong);stroke-width:1' }));
      }
    }
  }
  cols.forEach(([cx, n], c) => ys(n).forEach((cy) => pic.append(svg('circle', { cx, cy, r: 6, style: `fill:var(${c === 1 ? '--series-3' : '--series-1'})` }))));
  [[40, `${C} numbers`], [150, `${4 * C} numbers`], [260, `${C} numbers`]].forEach(([tx, t]) =>
    pic.append(svg('text', { x: tx, y: 174, 'text-anchor': 'middle', style: 'font:12px var(--sans);fill:var(--text-secondary)' }, t)));
  return h('div', {}, pic, caption('Only a few of the dots are drawn. Every line is one learned number, a parameter.'));
}

function residualPicture() {
  const before = numbers(7, 0.8, 8);
  const change = numbers(8, 0.35, 8);
  const added = before.map((v, i) => v + change[i]);
  const mean = added.reduce((a, b) => a + b, 0) / added.length;
  const sd = Math.sqrt(added.reduce((a, v) => a + (v - mean) ** 2, 0) / added.length) || 1;
  return h('div', { class: 'res-row' },
    strip(before), label('+'), strip(change), label('='), strip(added), label('→'), strip(added.map((v) => ((v - mean) / sd) * 0.5)),
    label('what was there'), label(''), label('what the step adds'), label(''), label('added together'), label(''), label('rescaled'));
}

// Example next-character scores, borrowed from the counting model: score = log(probability) + a constant.
function nextGuesses(ex) {
  const top = topK(ex.bigram.probs(ex.ids[ex.ids.length - 1]), 6);
  const shift = 2 - Math.log(top[0][1]);
  return top.map(([id, p]) => ({ id, p, score: Math.log(p) + shift }));
}

function outputPicture(ex) {
  return h('div', { class: 'tokens', style: { gap: '14px' } }, nextGuesses(ex).map((g) =>
    h('span', { class: 'enc' }, chip(ex, g.id), h('span', { class: 'enc-id' }, g.score.toFixed(1)))));
}

function softmaxPicture(ex) {
  return barList(nextGuesses(ex).map((g) => ({ label: showChar(ex.tok.chars[g.id]), value: g.p })), { max: 1, format: pct });
}
