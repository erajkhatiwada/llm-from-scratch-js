import { h, clear, showChar, inlineChar, debounce, tipOn } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, segmented, note, chapterLink, chapterNumber, rovingKeys, tipBelow } from '../lib/ui.js';
import { renderBars, shade, sequentialColor } from '../lib/charts.js';
import { topK } from '../lib/sampling.js';
import { state, gptReady, askGPT, snippet } from '../state.js';

export const meta = {
  id: 'transformer',
  part: 2,
  title: 'Attention: looking further back',
  promise: 'Give the model a memory longer than one character, with attention.',
  minutes: 4,
};

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok, bigram } = state;

  // ---- step 1: one character of context is not enough
  const ctxInput = h('input', { type: 'text', value: 'the', id: 'ctx-input', autocomplete: 'off', spellcheck: false });
  const ctxView = h('div', { class: 'lens', style: { fontSize: '20px', margin: '10px 0' } });
  const ctxBars = h('div');
  function updateCtx() {
    const text = ctxInput.value || ' ';
    const last = [...text].pop();
    const id = tok.stoi.get(last);
    clear(ctxView).append(h('span', { style: { opacity: 0.35 } }, text.slice(0, -1), h('span', { class: 'visually-hidden' }, ' (ignored) ')),
      h('span', { class: 'focus' }, last), h('span', { class: 'muted small', style: { fontFamily: 'var(--sans)', marginLeft: '10px' } }, '← the only character it sees'));
    if (id === undefined) {
      ctxBars.replaceChildren(h('p', { class: 'muted' }, `"${last}" never appears in your text.`));
      return;
    }
    renderBars(ctxBars, topK(bigram.probs(id), 6).map(([i, p]) => ({ label: showChar(tok.chars[i]), value: p })), { max: 1 });
  }
  ctxInput.addEventListener('input', updateCtx);

  // ---- step 2: attention as a weighted average of the past
  const attInput = h('textarea', { rows: 4, id: 'att-input' });
  attInput.value = snippet(Math.min(state.gpt.config.blockSize, 28));
  let attMode = 'equal';
  const attView = h('div', { class: 'lens', style: { fontSize: '20px', margin: '10px 0' } });
  const attNote = h('p', { class: 'muted small', role: 'status' });
  const attTop = h('p', { class: 'small' });
  let current = { chars: [], weights: [] };
  const describe = (j) => `"${showChar(current.chars[j])}" (position ${j + 1}) gets ${(current.weights[j] * 100).toFixed(1)}% of the last character's attention`;
  rovingKeys(attView, {
    label: 'Attention weights. Arrow keys read each character\'s weight.',
    items: () => [...attView.querySelectorAll('span[data-j]')],
    onMove: (i, el) => tipBelow(el, describe(i)),
  });
  async function updateAtt() {
    const text = [...attInput.value].slice(-state.gpt.config.blockSize).join('');
    if (!text) return;
    let weights = new Array([...text].length).fill(1 / [...text].length);
    attNote.textContent = 'Equal weights: the last character takes a plain average of everything before it. It can see the past, but it can\'t tell what matters.';
    if (attMode === 'learned') {
      if (state.gpt.status === 'idle') {
        attNote.replaceChildren('Your GPT hasn\'t been trained yet. You\'ll train it in ', chapterLink('training'), ', then come back here to see what it learned to look at.');
      } else if (!gptReady() || state.gpt.step < 50) {
        attNote.textContent = 'Your GPT has only just started training. Give it a minute and try again.';
      } else {
        const ids = Array.from(tok.encode(text));
        const r = await askGPT('inspect', { ids });
        // pick the head whose last row is most focused (lowest entropy)
        const { nLayer, nHead } = state.gpt.config;
        let best = 0;
        let bestEntropy = Infinity;
        r.attention.forEach((m, k) => {
          let e = 0;
          for (let j = 0; j < r.t; j++) {
            const p = m[(r.t - 1) * r.t + j];
            if (p > 0) e -= p * Math.log(p);
          }
          if (e < bestEntropy) {
            bestEntropy = e;
            best = k;
          }
        });
        weights = Array.from({ length: r.t }, (_, j) => r.attention[best][(r.t - 1) * r.t + j]);
        attNote.textContent = `Learned weights from your GPT at step ${state.gpt.step} (layer ${Math.floor(best / nHead) + 1} of ${nLayer}, head ${(best % nHead) + 1} of ${nHead}, the most focused one): the last character decided for itself which earlier characters matter. Chapter ${chapterNumber('inside')} shows every head.`;
      }
    }
    let max = 0;
    for (const w of weights) if (w > max) max = w;
    const chars = [...text];
    current = { chars, weights };
    clear(attView);
    chars.forEach((ch, j) => {
      const span = shade(h('span', { class: j === chars.length - 1 ? 'focus' : '', 'data-j': j }, inlineChar(ch)), (weights[j] / max) * 0.85);
      attView.append(tipOn(span, () => describe(j)));
    });
    const top = weights.map((w, j) => [w, j]).sort((a, b) => b[0] - a[0]).slice(0, 3);
    attTop.textContent = `Biggest weights: ${top.map(([w, j]) => `"${showChar(chars[j])}" ${(w * 100).toFixed(1)}%`).join(', ')}.`;
  }
  attInput.addEventListener('input', debounce(updateAtt, 200));

  const scale = h('div', { class: 'scale', 'aria-hidden': 'true' }, 'less weight',
    h('span', { class: 'scale-bar', style: { background: `linear-gradient(90deg, ${[0, 0.2, 0.4, 0.6, 0.85].map((t) => sequentialColor(t)).join(',')})` } }), 'more weight',
    h('span', { style: { marginLeft: '12px', outline: '2px solid var(--series-2)', borderRadius: '3px', padding: '0 4px' } }, 'x'), 'the character looking back');
  root.append(
    bigIdea('The counting model only sees one character back. To guess well you need more context. A ', h('b', {}, 'Transformer'), ' (the "T" in GPT) lets every position look back at all the earlier ones and decide which matter. That\'s called ', term('attention'), '.'),
    section('One character of memory isn\'t enough',
      h('p', {}, 'The counting model only looks at the last character (outlined in orange). Everything before it is ignored.'),
      lab('What the counting model sees',
        h('label', { class: 'field-label', for: 'ctx-input' }, 'Type some text'),
        ctxInput, ctxView,
        h('div', { class: 'output-label' }, 'Its guesses for the next character'),
        ctxBars,
        tryThis('Type "the", then change it to "she". Same last letter, so exactly the same guesses.', 'A person would guess very differently after "Once upon a ti" than after "ti". The counting model can\'t.'))),
    section('Attention: a smarter average of the past',
      h('p', {}, 'The simplest way to use more context: let the last character take an average of all the characters before it. Attention does the same thing, but the model ', h('em', {}, 'learns'), ' how much weight each earlier position should get. It can only look back: a character never sees what comes after it.'),
      lab('Where the last character looks',
        h('label', { class: 'field-label', for: 'att-input' }, 'Text to look at (the last character does the looking)'),
        attInput,
        h('div', { style: { margin: '10px 0' } }, segmented([['equal', 'Equal average'], ['learned', 'Your GPT\'s attention']], attMode, (m) => { attMode = m; updateAtt(); }, { label: 'Which weights to show' })),
        scale,
        attView, attTop, attNote),
      note('How does it decide? Each position makes a "query" (what am I looking for?), every earlier position offers a "key" (what do I contain?), and a good query–key match earns a high weight. The matching positions then pass along their "value" (their information). The queries, keys and values are all learned.'),
      h('p', {}, 'Attention is the heart of a GPT, but not the whole of it. ', chapterLink('machine', 'Next: build the whole machine →'))),
  );

  updateCtx();
  updateAtt();
  return null;
}
