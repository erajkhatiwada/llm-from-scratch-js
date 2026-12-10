import { h, clear, showChar, inlineChar, fmt, pct, showTip, tipOn, debounce, codeFromFile } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, note, prereq, statusPill, icon, rovingKeys, tipBelow } from '../lib/ui.js';
import { Heatmap, Scatter, barList, shade, sequentialColor } from '../lib/charts.js';
import { topK } from '../lib/sampling.js';
import { pca2d } from '../lib/pca.js';
import { state, on, gptReady, askGPT, snippet } from '../state.js';

export const meta = {
  id: 'inside',
  part: 2,
  title: 'Look inside your GPT',
  promise: 'Open up your trained GPT and see what it pays attention to.',
  minutes: 6,
};

const VOWELS = new Set('aeiouAEIOU');

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok, bigram } = state;
  const T = () => state.gpt.config.blockSize;
  const waiting = h('div');
  const body = h('div');

  const input = h('textarea', { rows: 4, id: 'inside-input' });
  const checkpoint = h('span'); // which training step these diagnostics come from
  input.value = snippet(T());

  // step 1
  const gptBars = h('div');
  const countBars = h('div');
  // step 2
  const heads = h('div', { class: 'head-grid', role: 'group', 'aria-label': 'Attention heads: pick one' });
  const lens = h('div', { class: 'lens', style: { fontSize: '19px' } });
  const headInfo = h('p', { class: 'muted small', 'aria-live': 'polite' });
  const weightOf = (j) => {
    if (!result || j > focus) return 0;
    return result.attention[selectedHead][focus * result.t + j];
  };
  rovingKeys(lens, {
    label: 'Your text: arrow keys move the position doing the looking',
    items: () => [...lens.querySelectorAll('span[data-j]')],
    onMove: (i) => {
      focus = i;
      renderLens();
      const el = lens.querySelector(`span[data-j="${i}"]`);
      if (el) {
        el.classList.add('kb-focus');
        tipBelow(el, `Position ${i + 1}, "${showChar(tok.chars[result.ids[i]])}", is looking back. Its biggest weight: ${topWeight()}.`);
      }
    },
  });
  function topWeight() {
    let best = 0;
    for (let j = 1; j <= focus; j++) if (weightOf(j) > weightOf(best)) best = j;
    return `"${showChar(tok.chars[result.ids[best]])}" at position ${best + 1}, ${pct(weightOf(best))}`;
  }
  const bigHeat = new Heatmap({ cell: 14, rowTitle: 'this position…', colTitle: '…looks at this one' });
  let selectedHead = 0;
  let focus = -1;
  // step 3
  const surpriseLens = h('div', { class: 'lens' });
  const surpriseLine = h('p');
  // step 4
  const scatter = new Scatter({
    height: 380,
    groups: ['vowels', 'consonants', 'everything else'],
    onHover: (i, e) => showTip(e, `"${showChar(tok.chars[i])}" (token ${i})`),
  });

  let result = null;

  async function inspect() {
    if (!gptReady()) return;
    const ids = Array.from(tok.encode(input.value)).slice(-T());
    if (ids.length < 2) return;
    try {
      result = await askGPT('inspect', { ids });
    } catch {
      return; // training was reset while we asked: the next update draws again
    }
    checkpoint.replaceChildren(statusPill('done', `From your GPT at step ${state.gpt.step}`));
    if (focus < 0 || focus >= result.t) focus = result.t - 1;
    renderPrediction();
    renderHeads();
    renderLens();
    renderSurprise();
  }

  function renderPrediction() {
    const last = result.ids[result.t - 1];
    gptBars.replaceChildren(h('h3', {}, `Your GPT (step ${state.gpt.step}): uses all ${result.t} characters`),
      barList(topK(result.probs, 8).map(([i, p]) => ({ label: showChar(tok.chars[i]), value: p })), { max: 1 }));
    countBars.replaceChildren(h('h3', {}, 'Counting model: uses only the last one'),
      barList(topK(bigram.probs(last), 8).map(([i, p]) => ({ label: showChar(tok.chars[i]), value: p, color: '--series-2' })), { max: 1 }));
  }

  function renderHeads() {
    const { nLayer, nHead } = state.gpt.config;
    const t = result.t;
    clear(heads);
    for (let l = 0; l < nLayer; l++) {
      const row = h('div', { class: 'head-row' }, h('span', {}, `Layer ${l + 1}`));
      for (let hd = 0; hd < nHead; hd++) {
        const k = l * nHead + hd;
        const size = 64;
        const canvas = h('canvas', { width: size, height: size, 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px` } });
        row.append(h('button', {
          type: 'button',
          class: 'head-button',
          'aria-pressed': k === selectedHead ? 'true' : 'false',
          'aria-label': `Layer ${l + 1}, head ${hd + 1}`,
          onclick: () => {
            selectedHead = k;
            renderHeads();
            renderLens();
            heads.querySelector(`[aria-label="Layer ${l + 1}, head ${hd + 1}"]`)?.focus();
          },
        }, canvas, `H${hd + 1}`));
        const ctx = canvas.getContext('2d');
        const cs = size / t;
        const m = result.attention[k];
        for (let i = 0; i < t; i++) {
          for (let j = 0; j <= i; j++) {
            ctx.fillStyle = sequentialColor(Math.sqrt(m[i * t + j]));
            ctx.fillRect(j * cs, i * cs, Math.ceil(cs), Math.ceil(cs));
          }
        }
      }
      heads.append(row);
    }
  }

  function renderLens() {
    const t = result.t;
    const m = result.attention[selectedHead];
    const { nHead } = state.gpt.config;
    clear(lens);
    let max = 0;
    for (let j = 0; j <= focus; j++) max = Math.max(max, m[focus * t + j]);
    result.ids.forEach((id, j) => {
      const w = j <= focus ? m[focus * t + j] : 0;
      const span = h('span', { class: j === focus ? 'focus' : '', 'data-j': j }, inlineChar(tok.chars[id]));
      if (j <= focus) shade(span, (max ? w / max : 0) * 0.9);
      else span.style.color = 'var(--text-secondary)'; // later characters: it can't look ahead
      span.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse') return;
        focus = j;
        renderLens();
      });
      span.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        focus = j;
        renderLens();
      });
      lens.append(tipOn(span, () => (j > focus ? `"${showChar(tok.chars[id])}" comes later: position ${focus + 1} can't look at it` : `"${showChar(tok.chars[id])}" gets ${pct(w)} of position ${focus + 1}'s attention`)));
    });
    headInfo.textContent = `Layer ${Math.floor(selectedHead / nHead) + 1}, head ${(selectedHead % nHead) + 1}. Position ${focus + 1} (outlined in orange) is doing the looking; darker characters get more of its attention, grey ones come later and can't be seen. Its biggest weight: ${topWeight()}. Hover or tap a character, or focus the text and use the arrow keys, to move the outline.`;
    bigHeat.setData(m, { rowLabels: result.ids.map((i) => showChar(tok.chars[i])), colLabels: result.ids.map((i) => showChar(tok.chars[i])), max: 1 });
  }

  function renderSurprise() {
    clear(surpriseLens);
    let gptTotal = 0;
    let countTotal = 0;
    result.nextProbs.forEach((p, i) => {
      const prev = result.ids[i];
      const id = result.ids[i + 1];
      const s = -Math.log(p);
      const cp = bigram.probs(prev)[id];
      gptTotal += s;
      countTotal -= Math.log(cp);
      const span = shade(h('span', {}, inlineChar(tok.chars[id])), Math.min(1, s / 6));
      surpriseLens.append(tipOn(span, () => h('div', {},
        h('div', { class: 'tip-title mono' }, `"${showChar(tok.chars[id])}"`),
        `Your GPT gave it ${pct(p)} (surprise ${s.toFixed(2)})`, h('br'),
        `Counting model gave it ${pct(cp)} (surprise ${(-Math.log(cp)).toFixed(2)})`)));
    });
    const n = Math.max(1, result.nextProbs.length);
    surpriseLine.textContent = `Average surprise on this text: your GPT ${fmt(gptTotal / n)}, counting model ${fmt(countTotal / n)}. Lower is better.`;
  }

  async function renderEmbeddings() {
    let got;
    try {
      got = await askGPT('embeddings');
    } catch {
      return;
    }
    const { wte, V, C } = got;
    const rows = Array.from({ length: V }, (_, i) => wte.subarray(i * C, (i + 1) * C));
    const xy = pca2d(rows);
    scatter.setData(xy.map(([x, y], i) => {
      const ch = tok.chars[i];
      const group = VOWELS.has(ch) ? 0 : /[a-z]/i.test(ch) ? 1 : 2;
      return { x, y, label: showChar(ch), group };
    }));
  }

  const scaleBar = (from, to) => h('div', { class: 'scale', 'aria-hidden': 'true' }, from,
    h('span', { class: 'scale-bar', style: { background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => sequentialColor(t)).join(',')})` } }), to);

  function build() {
    clear(body).append(
      section('What it predicts',
        lab({ title: 'Next-character predictions', status: checkpoint },
          h('label', { class: 'field-label', for: 'inside-input' }, 'Type anything; both models predict the character after it'),
          input,
          h('div', { class: 'grid-2', style: { marginTop: '14px' } }, gptBars, countBars),
          h('p', { class: 'chart-help' }, 'Both use the same scale, 0% to 100%. Your GPT can use all the characters you typed (up to its context window); the counting model only uses the last one.'))),
      section('Where it looks: attention',
        h('p', {}, 'Each small square is one attention head: rows are positions doing the looking, columns are the positions they look at (only earlier ones, so it\'s a triangle). Pick a head to read it on your text.'),
        lab('Attention heads',
          heads,
          h('div', { class: 'output-label', style: { marginTop: '16px' } }, 'The selected head, on your text'),
          scaleBar('little attention', 'a lot'),
          lens,
          headInfo,
          h('details', { class: 'more-detail' }, h('summary', {}, 'The full attention grid for this head'), bigHeat.el),
          tryThis('Find a head that mostly looks at the character just before. Many models grow one: it\'s a "previous-character" head.', 'Find a head that jumps back to the last space or line break. It\'s tracking where the current word started.'))),
      section('Where it\'s confused',
        h('p', {}, 'Each character is shaded by how surprised your GPT was to see it. Hover or tap a character to compare with the counting model.'),
        lab('Surprise, character by character',
          scaleBar('saw it coming', 'surprised'),
          surpriseLens, surpriseLine),
        note('The start of a word is usually dark and the end is light: once a word has begun, it\'s easy to finish.')),
      section('How it sees characters: embeddings',
        h('p', {}, 'Each character\'s ', term('embedding'), ` is a list of ${state.gpt.config.nEmbd} learned numbers. Squashed down to 2D (with a method called PCA), characters that the model treats alike land close together.`),
        lab('Embedding map',
          h('div', { class: 'row' }, h('button', { onclick: renderEmbeddings }, icon('restart'), 'Refresh map')),
          scatter.el,
          h('p', { class: 'chart-help' }, `This 2D picture is a projection of ${state.gpt.config.nEmbd} dimensions, so distances are only approximate. Hover, tap, or focus the map and use the arrow keys to read each point.`)),
        h('p', {}, 'Nobody told the model what a vowel is. If vowels huddle together, it worked that out on its own, from how they are used in your text. Early in training the map is random noise.'),
        codeFromFile('Show me the code: attention', 'js/gpt/model.js', ['attentionForward'])),
    );
  }

  function update() {
    if (!gptReady()) {
      waiting.replaceChildren(prereq(state.gpt.status === 'idle' ? 'Train your GPT first' : 'Your GPT is getting ready',
        'Once your GPT has started training, this page shows what is happening inside it.',
        h('a', { class: 'button primary', href: '#/training' }, state.gpt.status === 'idle' ? 'Go to training' : 'Check on training', icon('right'))));
      return;
    }
    clear(waiting);
    if (!body.firstChild) {
      build();
      renderEmbeddings();
    }
    if (state.gpt.step < 200) waiting.append(note(`Your GPT has only trained ${state.gpt.step} steps, so its insides are still mostly random. The patterns get clearer as it trains.`));
    inspect();
  }

  input.addEventListener('input', debounce(() => {
    focus = -1;
    inspect();
  }, 200));

  root.append(
    bigIdea('Your GPT is nothing but numbers, but you can watch them work: what it predicts, where it looks, where it\'s confused, and how it groups characters.'),
    waiting, body,
  );
  update();
  const offs = [on('gpt-eval', debounce(() => {
    update();
    if (body.firstChild) renderEmbeddings();
  }, 300))];
  // the head thumbnails are drawn by hand: draw them again in the new theme's colors
  const onTheme = () => result && renderHeads();
  window.addEventListener('themechange', onTheme);
  offs.push(() => window.removeEventListener('themechange', onTheme));
  return () => offs.forEach((off) => off());
}
