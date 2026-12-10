import { h, clear, fmtInt, pct } from '../lib/dom.js';
import { bigIdea, section, lab, term, tryThis, slider, misconception, note, chapterNumber, prereq, statusPill, icon } from '../lib/ui.js';
import { renderBars } from '../lib/charts.js';
import { softmax, sampleIndex, topK } from '../lib/sampling.js';
import { on } from '../state.js';
import { llm, MODELS, loadModel, nextTokenLogits, tokenText } from '../real/llm.js';

export const meta = {
  id: 'sampler',
  part: 3,
  title: 'You are the sampler',
  promise: 'Pick a real LLM\'s next token yourself, one at a time.',
  minutes: 5,
};

function visible(text) {
  return text.replace(/ /g, '␣').replace(/\n/g, '↵');
}

// Shown by the real-LLM chapters until a model is loaded: why, how big, and the way to get it.
export function needsModel() {
  const box = h('div');
  const draw = () => {
    if (llm.status === 'loading') {
      box.replaceChildren(prereq('This chapter needs the real LLM',
        `Downloading ${llm.modelInfo.name}: ${Math.round(llm.progress * 100)}%. This page continues by itself when it's ready.`,
        h('div', { class: 'progress', style: { height: '10px', width: 'min(360px, 100%)' }, role: 'progressbar', 'aria-label': `${llm.modelInfo.name} download`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(llm.progress * 100) },
          h('span', { style: { width: `${llm.progress * 100}%` } }))));
      return;
    }
    const failed = llm.status === 'error';
    box.replaceChildren(prereq(failed ? `Couldn't load ${llm.modelInfo?.name || 'the model'}` : 'This chapter needs the real LLM',
      failed
        ? `${llm.error} Check your connection and try again, or try the smaller model.`
        : `It's a one-time download of about ${MODELS[0].webgpu.mb}–${MODELS[0].wasm.mb} MB, depending on your device. Your browser keeps it for next time, and it runs on this device only.`,
      h('button', { class: 'primary', onclick: () => loadModel(failed && llm.modelInfo ? llm.modelInfo : MODELS[0]) }, icon(failed ? 'restart' : 'download'), failed ? 'Try again' : `Download ${MODELS[0].name}`),
      h('a', { class: 'button', href: '#/download' }, 'Compare models first')));
  };
  draw();
  const off = on('llm', draw);
  box.cleanup = off;
  return box;
}

export function render(root) {
  if (llm.status !== 'ready') {
    const box = needsModel();
    root.append(bigIdea('A real LLM does exactly what your tiny GPT does: give it text, and it returns a probability for every token it knows. In this chapter, you do the picking.'), box);
    const off = on('llm', () => {
      // model just finished loading: draw this chapter again
      if (llm.status === 'ready') window.dispatchEvent(new Event('hashchange'));
    });
    return () => {
      off();
      box.cleanup();
    };
  }

  const { tokenizer } = llm;
  let temperature = 1;
  let last = null; // { logits, ids }
  const history = [];
  let busy = false;

  const START = 'Once upon a time, a little robot';
  const prompt = h('textarea', { rows: 4, id: 'sampler-prompt' }, START);
  const barsBox = h('div', { 'aria-live': 'polite' });
  const pipeline = h('div', { class: 'table-scroll', style: { maxHeight: 'none' } });
  const historyBox = h('div', { class: 'tokens', style: { marginTop: '8px' } });
  const info = h('p', { class: 'muted small' });
  const samplerStatus = h('span');
  const controls = [];
  const control = (el) => {
    controls.push(el);
    return el;
  };
  const setBusy = (on) => {
    busy = on;
    barsBox.style.opacity = on ? 0.55 : 1;
    barsBox.setAttribute('aria-busy', String(on));
    samplerStatus.replaceChildren(statusPill(on ? 'running' : 'done', on ? 'Scoring every token…' : `${llm.modelInfo.name} · ${llm.deviceLabel}`));
  };

  async function predict() {
    if (busy) return false;
    setBusy(true);
    try {
      last = await nextTokenLogits(prompt.value);
      showChoices();
      return true;
    } catch (err) {
      last = null;
      barsBox.replaceChildren(h('div', { class: 'error error-box', role: 'alert' },
        h('span', {}, `The model couldn't score the next token: ${err.message}`),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: predict }, icon('restart'), 'Try again'))));
      info.textContent = '';
      return false;
    } finally {
      setBusy(false);
    }
  }

  function probs() {
    return softmax(last.logits, temperature);
  }

  // (Named showChoices, not renderBars: a local renderBars hid the imported one and called itself forever.)
  function showChoices() {
    if (!last) return;
    const p = probs();
    const top = topK(p, 10);
    const covered = top.reduce((a, [, q]) => a + q, 0);
    renderBars(barsBox, top.map(([id, q], i) => ({
      rank: i + 1,
      label: visible(tokenText(tokenizer, id)),
      value: q,
      title: `Token ${id}: click to add it`,
      ariaLabel: `Add "${tokenText(tokenizer, id)}", choice ${i + 1}, ${pct(q)}`,
      onClick: () => choose(id, q, i + 1),
    })), { max: 1 }).classList.add('wide');
    info.textContent = `The model scored all ${fmtInt(last.logits.length)} tokens in its vocabulary. These top 10 hold ${pct(covered)} of the probability; the other ${fmtInt(last.logits.length - top.length)} tokens share the remaining ${pct(Math.max(0, 1 - covered))}. Your prompt is ${last.ids.length} tokens long.`;
    renderPipeline(top.slice(0, 4));
  }

  function renderPipeline(top) {
    const p = probs();
    const cell = (t, head) => h(head ? 'th' : 'td', { scope: head ? 'col' : undefined }, t);
    clear(pipeline).append(h('table', { class: 'data-table' },
      h('thead', {}, h('tr', {}, cell('token', true), cell('1. raw score (logit)', true), cell(`2. ÷ temperature (${temperature.toFixed(2)})`, true), cell('3. softmax → probability', true))),
      h('tbody', {}, top.map(([id]) => h('tr', {},
        h('td', { class: 'mono' }, visible(tokenText(tokenizer, id))),
        cell(last.logits[id].toFixed(2)),
        cell((last.logits[id] / temperature).toFixed(2)),
        cell(pct(p[id])))))));
  }

  function choose(id, p, rank) {
    if (busy) return Promise.resolve(false);
    prompt.value += tokenText(tokenizer, id);
    history.push({ id, p, rank });
    renderHistory();
    return predict();
  }

  function renderHistory() {
    clear(historyBox);
    for (const t of history.slice(-40)) {
      historyBox.append(h('span', { class: 'tok', title: `Probability ${pct(t.p)}, choice #${t.rank}` },
        h('span', {}, visible(tokenText(tokenizer, t.id))), h('span', { class: 'id' }, `#${t.rank} · ${pct(t.p)}`)));
    }
    if (!history.length) historyBox.append(h('span', { class: 'muted small' }, 'Nothing picked yet.'));
  }

  function roll() {
    if (!last || busy) return Promise.resolve(false);
    const p = probs();
    const id = sampleIndex(p);
    let rank = 1;
    for (let i = 0; i < p.length; i++) if (p[i] > p[id]) rank++;
    return choose(id, p[id], rank);
  }

  // Ten rolls in a row; the buttons wait, and an error stops the run.
  async function auto(n) {
    if (busy) return;
    controls.forEach((b) => { b.disabled = true; });
    try {
      for (let i = 0; i < n; i++) {
        if (!(await roll())) break;
      }
    } finally {
      controls.forEach((b) => { b.disabled = false; });
    }
  }

  function reset() {
    if (busy) return;
    prompt.value = START;
    history.length = 0;
    renderHistory();
    predict();
  }

  root.append(
    bigIdea(`A real LLM does exactly what your tiny GPT does: give it text, and it returns a probability for every one of its ${fmtInt(llm.modelInfo.vocab)} tokens. Then something has to pick one. In this chapter, that\'s you.`),
    section('Pick the next token',
      h('p', {}, 'Each bar below is one ', term('token'), `: a word piece, like the ones you built in chapter ${chapterNumber('tokenizers')}. A common word like "␣Paris" is a single token; a rare word comes out in several pieces. ␣ marks a space.`),
      lab({ title: 'You are the sampler', status: samplerStatus },
        h('div', { class: 'lab-grid inputs-left' },
          h('div', { class: 'stack' },
            h('label', { class: 'field-label', for: 'sampler-prompt', style: { marginBottom: 0 } }, 'The text so far (edit it, then Predict)'),
            prompt,
            h('div', { class: 'row' },
              control(h('button', { class: 'primary', onclick: predict }, 'Predict next token')),
              control(h('button', { onclick: roll }, '🎲 Let the die pick')),
              control(h('button', { onclick: () => auto(10) }, '🎲 × 10')),
              control(h('button', { class: 'subtle', onclick: reset }, icon('restart'), 'Reset'))),
            slider({ label: 'Temperature', min: 0.1, max: 2.5, step: 0.05, value: 1, format: (v) => v.toFixed(2), oninput: (v) => { temperature = v; showChoices(); } }),
            h('div', { class: 'output-label' }, 'Your picks so far'),
            historyBox,
            h('p', { class: 'muted small' }, '#1 means you took the favorite. Click a few long shots and see where the story goes.')),
          h('div', {},
            h('div', { class: 'output-label' }, 'The 10 most likely next tokens (click one to add it)'),
            barsBox, info)),
        tryThis('Use "The capital of France is" and look at the probability of " Paris".', 'Set temperature to 0.1 and roll ten times: always the favorite. Then try 2.0.', 'Pick the least likely option three times in a row. Does the story recover?'))),
    section('From raw scores to a choice',
      h('p', {}, 'The model\'s real output is a raw score for every token (', term('logits'), '). Two more steps turn them into the bars above. Change the temperature and watch column 2 stretch or squeeze the scores:'),
      pipeline,
      misconception('the model picks the next token.', 'the model only scores every possible token. A separate, simple piece of code (the sampler) rolls the die. The same model with a different sampler writes differently.'),
      note('Predicting one token at a time doesn\'t mean there\'s no plan. Researchers have found models working out a rhyme several words before writing it (', h('a', { href: 'https://www.anthropic.com/research/tracing-thoughts-language-model', target: '_blank', rel: 'noopener' }, 'Anthropic, 2025'), '). The planning lives in the numbers inside, not in the text so far.')),
  );
  renderHistory();
  predict();
  return null;
}
