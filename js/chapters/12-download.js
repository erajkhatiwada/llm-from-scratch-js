import { h, clear, fmtInt } from '../lib/dom.js';
import { bigIdea, section, lab, term, note, misconception, statusPill, icon } from '../lib/ui.js';
import { state, on } from '../state.js';
import { llm, MODELS, loadModel, detectBackend } from '../real/llm.js';
import { countParams } from '../gpt/model.js';

export const meta = {
  id: 'download',
  part: 3,
  title: 'Meet a real LLM',
  promise: 'Download a real LLM into your browser and compare it with yours.',
  minutes: 5,
};

function humanCount(n) {
  if (n >= 1e12) return `${+(n / 1e12).toFixed(1)} trillion`;
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)} billion`;
  if (n >= 1e6) return `${+(n / 1e6).toFixed(0)} million`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(0)} thousand`;
  return String(n);
}

export function render(root) {
  let chosen = llm.modelInfo || MODELS[0];
  let backend = null;
  const picker = h('div', { class: 'model-choice', role: 'group', 'aria-label': 'Models' });
  const action = h('div', { style: { marginTop: '14px' }, 'aria-live': 'polite' });
  const compare = h('div');

  function renderPicker() {
    clear(picker);
    for (const m of MODELS) {
      const needsGpu = !m.wasm;
      const blocked = backend && needsGpu && !backend.webgpu;
      const size = backend?.webgpu && m.webgpu ? m.webgpu.mb : m.wasm?.mb ?? m.webgpu.mb;
      const loaded = llm.status === 'ready' && llm.modelInfo?.id === m.id;
      const loading = llm.status === 'loading' && llm.modelInfo?.id === m.id;
      const failed = llm.status === 'error' && llm.modelInfo?.id === m.id;
      picker.append(h('button', {
        type: 'button',
        class: `sample${chosen.id === m.id ? ' on' : ''}`,
        'aria-pressed': chosen.id === m.id ? 'true' : 'false',
        disabled: blocked || llm.status === 'loading',
        onclick: () => {
          chosen = m;
          renderAll();
        },
      },
      h('span', { class: 'row spread' }, h('b', {}, m.name),
        loaded ? statusPill('done', `Loaded ${llm.deviceLabel}`) : loading ? statusPill('running', `${Math.round(llm.progress * 100)}%`) : failed ? statusPill('error', 'Failed') : null),
      h('span', {}, m.blurb),
      h('span', {}, `${humanCount(m.params)} parameters · about ${size} MB download ${backend ? (backend.webgpu ? 'for your GPU' : 'for your CPU') : ''}${blocked ? ' · not available: no WebGPU' : ''}`)));
    }
  }

  function renderAction() {
    clear(action);
    if (backend) {
      action.append(h('p', { class: 'muted small' }, backend.webgpu
        ? 'Your browser offers WebGPU, so the model will try your graphics chip first (faster), and fall back to your processor if that fails.'
        : 'No WebGPU in this browser, so the model will run on your processor. It works, just more slowly. Recent Chrome, Edge or Safari offer WebGPU.'));
    } else {
      action.append(h('p', { class: 'muted small' }, 'Checking what this device supports…'));
    }
    if (llm.status === 'ready' && llm.modelInfo.id === chosen.id) {
      action.append(h('div', { class: 'interpretation good' },
        h('b', {}, 'Ready'),
        `${chosen.name} is loaded and running ${llm.deviceLabel} (${llm.dtype} weights). `,
        h('a', { href: '#/sampler' }, 'Next: see what it predicts →')));
      return;
    }
    if (llm.status === 'loading') {
      action.append(
        h('p', {}, statusPill('running', 'Downloading'), ` ${llm.modelInfo.name}: ${Math.round(llm.progress * 100)}%`),
        h('div', { class: 'progress', style: { height: '10px' }, role: 'progressbar', 'aria-label': `${llm.modelInfo.name} download`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(llm.progress * 100) },
          h('span', { style: { width: `${llm.progress * 100}%` } })),
        h('p', { class: 'muted small' }, 'This happens once: your browser keeps a copy for next time. It keeps going if you read other chapters.'));
      return;
    }
    if (llm.status === 'error') {
      action.append(h('div', { class: 'error error-box', role: 'alert' },
        h('span', {}, `Couldn't load ${llm.modelInfo?.name || 'the model'}: ${llm.error}`),
        h('span', { class: 'small' }, 'Check your connection and try again. If it keeps failing, this device may not have enough memory: try the smaller model.')));
    }
    action.append(h('button', { class: 'primary large', onclick: () => loadModel(chosen) }, icon(llm.status === 'error' ? 'restart' : 'download'),
      llm.status === 'error' && llm.modelInfo?.id === chosen.id ? `Try ${chosen.name} again` : llm.status === 'ready' ? `Switch to ${chosen.name}` : `Download ${chosen.name}`));
    if (llm.status === 'ready') action.append(h('p', { class: 'muted small' }, `${llm.modelInfo.name} is loaded now; switching frees it and downloads ${chosen.name} (unless your browser already has it).`));
  }

  function renderCompare() {
    // your GPT's size, even if you haven't trained it yet
    const yours = countParams({ ...state.gpt.config, vocabSize: state.tok?.size || 65 });
    const theirs = chosen.params;
    const TRILLION = 1e12;
    // Squares with area proportional to parameter count; the largest in a panel gets the full size.
    const big = 140;
    const square = (n, largest, color) => {
      const side = Math.max(1.5, big * Math.sqrt(n / largest)); // 1.5px: still visible, barely enlarged
      return h('div', { class: 'sq', style: { width: `${side}px`, height: `${side}px`, background: `var(${color})` } });
    };
    const times = (a, b) => fmtInt(Number((a / b).toPrecision(2)));
    // the trillion-parameter square at the first panel's scale (1 CSS pixel is about 0.26 mm)
    const trillionMeters = (big * Math.sqrt(TRILLION / theirs) * 0.2646) / 1000;
    const textChars = state.data ? state.data.text.length : 0;
    clear(compare).append(
      h('div', { class: 'compare' },
        panel('Side by side',
          item(square(yours, theirs, '--series-2'), 'Your tiny GPT', `${fmtInt(yours)} parameters`),
          item(square(theirs, theirs, '--series-1'), chosen.name, `${humanCount(theirs)} parameters`)),
        panel(`Zoomed out ${Math.round(Math.sqrt(TRILLION / theirs))}×`,
          item(square(theirs, TRILLION, '--series-1'), chosen.name, 'now just a speck'),
          item(square(TRILLION, TRILLION, '--series-3'), 'A 1-trillion-parameter model', `at the first panel's scale: ${trillionMeters.toFixed(1)} meters wide`))),
      h('p', { class: 'chart-help' }, `Each square's area is proportional to the number of parameters, so a square 10 times wider holds 100 times more. ${chosen.name} is about ${times(theirs, yours)} times bigger than your GPT, and a 1-trillion-parameter model is about ${times(TRILLION, theirs)} times bigger again. (Your GPT's square uses the size chosen in chapter 8.)`),
      h('div', { class: 'table-scroll', style: { maxHeight: 'none' } }, h('table', { class: 'model-table' },
        h('thead', {}, h('tr', {}, h('th', {}, h('span', { class: 'visually-hidden' }, 'Property')), h('th', { scope: 'col' }, 'Your tiny GPT'), h('th', { scope: 'col' }, chosen.name))),
        h('tbody', {},
          row('Parameters', fmtInt(yours), humanCount(theirs)),
          row('Trained on', textChars ? `your text: ${fmtInt(textChars)} characters` : 'your text', `about ${humanCount(chosen.trainTokens)} tokens of web pages, books, code…`),
          row('Training took', 'a few minutes on your device', 'weeks on a cluster of GPUs'),
          row('Tokens', `${state.tok ? state.tok.size : '~70'} characters`, `${fmtInt(chosen.vocab)} word pieces`),
          row('Then', '—', 'a second round of training on example conversations, so it answers instead of just continuing text')))));
  }

  // one view at one scale: every square in it can be compared with the others
  function panel(label, ...items) {
    return h('div', { class: 'compare-panel' }, h('div', { class: 'compare-label' }, label), h('div', { class: 'compare-row' }, items));
  }

  // squares sit on one shared baseline, whatever the length of their captions
  function item(square, name, caption) {
    return h('div', { class: 'compare-item' }, h('div', { class: 'stage' }, square), h('b', {}, name), caption);
  }

  function row(a, b, c) {
    return h('tr', {}, h('th', { scope: 'row' }, a), h('td', {}, b), h('td', {}, c));
  }

  function renderAll() {
    renderPicker();
    renderAction();
    renderCompare();
  }

  root.append(
    bigIdea('A real LLM is the same machine you just built: tokens in, a probability for every possible next token out. What\'s different is scale: millions of times more text, thousands of times more parameters, bigger tokens, and a second round of training to make it follow instructions.'),
    section('Pick a model and download it',
      h('p', {}, 'These are real, openly published models. They run entirely on your device: no account, no server, and your text stays private. Neither gets every answer right; the bigger one is noticeably better at reading.'),
      lab('Choose a real LLM', picker, action),
      note('To make them small enough to download, these models use ', term('quantization'), ': each parameter is stored in 4 or 8 bits instead of 32. It\'s like saving a photo as a smaller JPEG: a little detail is lost, and the probabilities shift slightly.')),
    section('Your model vs. a real one',
      lab('Size, to scale', compare),
      misconception('an LLM stores a copy of the text it was trained on.', 'a 135-million-parameter model fits in about 130 MB, while the text it was trained on would fill thousands of times more. It can\'t have stored it all. It keeps compressed patterns, which is why it can be fluent and still get facts wrong.')),
  );

  detectBackend().then((b) => {
    backend = b;
    if (!b.webgpu && !chosen.wasm) chosen = MODELS[0];
    renderAll();
  });
  renderAll();
  return on('llm', () => {
    renderPicker();
    renderAction();
  });
}
