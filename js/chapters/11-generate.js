import { h, clear, showChar, pct, hideTip, tipOn, codeFromFile, copyText } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, misconception, segmented, chapterLink, prereq, icon, rovingKeys, tipBelow, statusPill } from '../lib/ui.js';
import { shade, sequentialColor } from '../lib/charts.js';
import { state, on, gptReady, askGPT } from '../state.js';
import { reducedMotion } from '../lib/motion.js';

export const meta = {
  id: 'generate',
  part: 2,
  title: 'Let it write',
  promise: 'Let your GPT write, and catch it whenever it copies your file.',
  minutes: 4,
};

const COPY_RUN = 12; // this many characters in a row, found in your file = copied

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok } = state;
  let length = 300;
  let temperature = 0.8;
  let showCopies = true;
  let promptIds = [];
  let tokens = [];
  let busy = false;

  const promptInput = h('input', { type: 'text', id: 'gen-prompt', placeholder: 'Leave empty to start at a line break', autocomplete: 'off', spellcheck: false });
  const output = h('div', { class: 'lens gen-output', style: { minHeight: '160px' } });
  const branchPanel = h('div', { 'aria-live': 'polite' });
  const copyLine = h('p', { class: 'muted small', role: 'status' });
  const button = h('button', { class: 'primary', onclick: () => generateFrom(startIds(), []) }, 'Generate');
  const copyButton = h('button', { type: 'button', class: 'small', disabled: true, onclick: () => copyText(tok.decode(promptIds) + tokens.map((t) => tok.chars[t.id]).join(''), copyButton) }, icon('copy'), 'Copy text');
  const genStatus = h('span');
  const waiting = h('div');
  const tokenEls = () => [...output.querySelectorAll('span[data-i]')];
  rovingKeys(output, {
    label: 'Generated text: arrow keys read each character, Enter picks something else at that spot',
    items: tokenEls,
    onMove: (i, el) => tipBelow(el, tipFor(i)),
    onActivate: (i) => showBranch(i),
  });
  function tipFor(i) {
    const t = tokens[i];
    return h('div', {},
      h('div', { class: 'tip-title' }, `Picked "${showChar(tok.chars[t.id])}" (it had ${pct(t.p)})`),
      h('div', { class: 'muted' }, 'Top choices were:'),
      t.top.map(([id, p]) => h('div', { class: 'mono' }, `${showChar(tok.chars[id])}  ${pct(p)}`)),
      h('div', { class: 'muted' }, 'Click, or press Enter, to pick something else here'));
  }

  function startIds() {
    const typed = Array.from(tok.encode(promptInput.value));
    if (typed.length) return typed;
    return tok.stoi.has('\n') ? [tok.stoi.get('\n')] : [state.ids[0]];
  }

  async function generateFrom(prompt, keep) {
    if (busy || !gptReady()) return;
    busy = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Writing…';
    genStatus.replaceChildren(statusPill('running', 'Writing'));
    promptIds = prompt;
    const context = [...prompt, ...keep.map((t) => t.id)];
    const n = Math.max(1, length - keep.length);
    try {
      const r = await askGPT('generate', { ids: context, n, temperature });
      tokens = [...keep, ...r.tokens];
      renderOutput(keep.length);
      genStatus.replaceChildren(statusPill('done', `${tokens.length} characters · step ${state.gpt.step} model`));
    } catch (err) {
      genStatus.replaceChildren(statusPill('error', 'Failed'));
      branchPanel.replaceChildren(h('p', { class: 'error', role: 'alert' }, `Couldn't generate: ${err.message}. Try again.`));
    } finally {
      busy = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Regenerate';
      copyButton.disabled = !tokens.length;
    }
  }

  // chars: one string per generated token. Marks every run of COPY_RUN tokens
  // that also appears somewhere in your file.
  function copiedMask(chars) {
    const mask = new Uint8Array(chars.length);
    const source = state.data.text;
    for (let i = 0; i + COPY_RUN <= chars.length; i++) {
      if (source.includes(chars.slice(i, i + COPY_RUN).join(''))) mask.fill(1, i, i + COPY_RUN);
    }
    return mask;
  }

  // streamFrom: index of the first new token, to write the new text out
  // a few characters per frame behind a cursor. null shows everything at once.
  let streamRun = 0;
  function renderOutput(streamFrom = null) {
    const run = ++streamRun;
    clear(output);
    clear(branchPanel);
    const prompt = tok.decode(promptIds);
    if (prompt.trim()) output.append(h('span', { class: 'gen-prompt' }, prompt));
    const chars = tokens.map((t) => tok.chars[t.id]);
    const mask = showCopies ? copiedMask(chars) : new Uint8Array(chars.length);
    const spans = tokens.map((t, i) => {
      const span = shade(h('span', {
        class: mask[i] ? 'copied' : '',
        'data-i': i,
        style: { cursor: 'pointer' },
        onclick: () => showBranch(i),
      }, tok.chars[t.id]), t.p * 0.85);
      return tipOn(span, () => tipFor(i));
    });
    if (streamFrom === null || reducedMotion()) {
      output.append(...spans);
    } else {
      output.append(...spans.slice(0, streamFrom));
      const caret = h('span', { class: 'caret' });
      output.append(caret);
      let i = streamFrom;
      const write = () => {
        if (run !== streamRun || !output.isConnected) return;
        const next = Math.min(spans.length, i + 4);
        caret.before(...spans.slice(i, next));
        i = next;
        if (i < spans.length) requestAnimationFrame(write);
        else setTimeout(() => caret.remove(), 700);
      };
      requestAnimationFrame(write);
    }
    const copied = mask.reduce((a, b) => a + b, 0);
    copyLine.textContent = showCopies
      ? `${Math.round((copied / Math.max(1, chars.length)) * 100)}% of this text (wavy underline) appears word for word in your file, ${COPY_RUN}+ characters in a row. The rest is new. This measures copying, not quality or correctness.`
      : '';
  }

  function showBranch(i) {
    hideTip();
    const t = tokens[i];
    branchPanel.replaceChildren(h('div', { class: 'note' },
      h('p', {}, `At character ${i + 1} the model had these options. Pick one, and it rewrites everything after it:`),
      h('div', { class: 'row' }, t.top.map(([id, p]) => h('button', {
        class: id === t.id ? 'small primary' : 'small',
        'aria-pressed': id === t.id ? 'true' : 'false',
        onclick: () => generateFrom(promptIds, [...tokens.slice(0, i), { id, p, top: t.top }]),
      }, h('span', { class: 'mono' }, showChar(tok.chars[id])), pct(p))))));
    branchPanel.querySelector('button')?.focus();
  }

  function update() {
    if (!gptReady()) {
      waiting.replaceChildren(prereq(state.gpt.status === 'idle' ? 'Train your GPT first' : 'Your GPT is still getting ready',
        'This chapter lets your own GPT write, so it needs to have trained for a little while.',
        h('a', { class: 'button primary', href: '#/training' }, state.gpt.status === 'idle' ? 'Go to training' : 'Check on training', icon('right'))));
      button.disabled = true;
      return;
    }
    button.disabled = busy;
    clear(waiting);
  }

  const key = h('div', { class: 'key-list', 'aria-label': 'Key' },
    h('span', {}, h('span', { class: 'gen-prompt mono' }, 'abc'), 'your start (prompt)'),
    h('span', {}, h('span', { class: 'key', style: { background: sequentialColor(0.2) } }), h('span', { class: 'key', style: { background: sequentialColor(0.8) } }), 'written by the model: darker = more confident'),
    h('span', {}, h('span', { class: 'mono', style: { textDecoration: 'underline wavy var(--series-2)', textUnderlineOffset: '4px' } }, 'abc'), 'also in your file, word for word'));
  root.append(
    bigIdea('Writing text is the guessing game run forwards: predict the next character, roll the die, add the result to the text, and predict again. Every character below was one roll.'),
    waiting,
    section('Generate',
      lab({ title: 'Let your GPT write', status: genStatus },
        h('div', { class: 'lab-grid inputs-left' },
          h('div', { class: 'stack' },
            h('label', { class: 'field-label', for: 'gen-prompt', style: { marginBottom: 0 } }, 'Start with (optional)'),
            promptInput,
            slider({ label: 'Length (characters)', min: 50, max: 800, step: 10, value: length, oninput: (v) => { length = v; } }),
            slider({ label: 'Temperature', min: 0.1, max: 2, step: 0.05, value: temperature, format: (v) => v.toFixed(2), oninput: (v) => { temperature = v; } }),
            h('div', { class: 'row' }, button),
            segmented([['on', 'Show copying'], ['off', 'Hide copying']], 'on', (v) => {
              showCopies = v === 'on';
              if (tokens.length) renderOutput();
            }, { label: 'Copy detector' })),
          h('div', {},
            h('div', { class: 'row spread' }, h('div', { class: 'output-label', style: { margin: 0 } }, 'Output'), copyButton),
            output,
            key,
            copyLine,
            branchPanel)),
        h('p', { class: 'chart-help' }, 'Hover or tap a character for the alternatives the model considered; click it (or focus the output, move with the arrow keys and press Enter) to branch from there.'),
        tryThis(
          'Set the temperature to 0.1: it repeats its favorite patterns. Set it to 2: chaos.',
          'Start with a word from your text and see how it continues.',
        ))),
    section('What to notice',
      h('ul', {},
        h('li', {}, h('b', {}, 'Confidence is not correctness. '), 'Dark (confident) characters can still be wrong or make no sense. The model is sure about spelling patterns, not facts.'),
        h('li', {}, h('b', {}, 'Mostly new, a little copied. '), 'Lots of underlining means the model has memorized your file. Train on a tiny file for a long time and watch it spread.'),
        h('li', {}, h('b', {}, 'One different roll changes everything after it. '), 'Branch from any character and pick another option.')),
      misconception('generating text teaches the model something.', 'nothing you do here changes a single parameter. The same weights, the same prompt and the same dice rolls always give the same text.'),
      h('p', {}, 'Go back to the ', h('a', { href: '#/game' }, 'guessing game'), ': your GPT now plays too. Does it beat you?'),
      h('p', {}, h('b', {}, 'Part 2 done. '), 'You built a complete language model: ', term('token', 'tokens'), ', probabilities, training, attention and ', term('sampling'), '. Real LLMs are this same recipe, scaled up enormously. ',
        chapterLink('download', 'Next: meet a real one →')),
      codeFromFile('Show me the code: the generation loop', 'js/gpt/worker.js', ['generate'])),
  );
  update();
  if (gptReady()) generateFrom(startIds(), []);
  const offs = [on('gpt-eval', () => {
    const wasReady = !waiting.firstChild;
    update();
    if (!wasReady && gptReady() && !tokens.length) generateFrom(startIds(), []);
  })];
  return () => offs.forEach((off) => off());
}
