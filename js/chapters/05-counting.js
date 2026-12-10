import { h, showChar, inlineChar, fmtInt, fmt, pct, options, showTip, tipOn, codeBlock } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, misconception, metricGrid } from '../lib/ui.js';
import { Heatmap, renderBars, shade, sequentialColor } from '../lib/charts.js';
import { applyTemperature, sampleIndex, topK } from '../lib/sampling.js';
import { Bigram } from '../lib/bigram.js';
import { state, snippet } from '../state.js';

export const meta = {
  id: 'counting',
  part: 2,
  title: 'The counting model',
  promise: 'Build the simplest possible language model, with nothing but counting.',
  minutes: 6,
};

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok, bigram } = state;
  const V = tok.size;

  // the most common characters, so the table stays readable
  const shown = tok.counts.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0]).slice(0, Math.min(26, V)).map(([, i]) => i);
  const labels = shown.map((i) => showChar(tok.chars[i]));
  const values = new Float32Array(shown.length * shown.length);
  shown.forEach((a, r) => shown.forEach((b, c) => {
    values[r * shown.length + c] = bigram.rowTotals[a] ? bigram.counts[a * V + b] / bigram.rowTotals[a] : 0;
  }));

  let selected = shown.find((i) => /[a-z]/i.test(tok.chars[i])) ?? shown[0];
  let temperature = 1;

  const heat = new Heatmap({
    rowLabels: labels,
    colLabels: labels,
    cell: 20,
    rowTitle: 'this character…',
    colTitle: '…is followed by this one',
    onHover: (r, c, e) => {
      const a = shown[r];
      const b = shown[c];
      const n = bigram.counts[a * V + b];
      showTip(e, h('div', {},
        h('div', { class: 'tip-title mono' }, `"${showChar(tok.chars[a])}" → "${showChar(tok.chars[b])}"`),
        `${fmtInt(n)} times out of ${fmtInt(bigram.rowTotals[a])} (${pct(values[r * shown.length + c])})`,
        h('div', { class: 'muted' }, 'Click or press Enter to explore this row')));
    },
    onClick: (r) => {
      selected = shown[r];
      picker.value = String(selected);
      renderRow();
    },
  });
  heat.setData(values);

  // step 2: one row as probabilities, plus a die to roll
  const rowTitle = h('div', { class: 'output-label' });
  const bars = h('div');
  const normal = h('p', { class: 'muted small' });
  const dice = h('span', { class: 'dice', 'aria-hidden': 'true' }, '🎲');
  const rolled = h('div', { class: 'roll-result', 'aria-live': 'polite' });
  const rolls = [];
  // the same rows as the table, as a list: a way in without a mouse
  const picker = h('select', { id: 'count-row', style: { maxWidth: '220px' }, onchange: () => {
    selected = Number(picker.value);
    renderRow();
  } }, shown.map((i) => h('option', { value: String(i) }, `"${showChar(tok.chars[i])}" (${fmtInt(tok.counts[i])} times)`)));
  picker.value = String(selected);

  function renderRow() {
    heat.selectedRow = shown.indexOf(selected);
    heat.draw();
    const probs = applyTemperature(bigram.probs(selected, 0), temperature);
    const ch = showChar(tok.chars[selected]);
    rowTitle.textContent = `After "${ch}", the next character is… (temperature ${temperature.toFixed(2)})`;
    const top = topK(probs, 10);
    renderBars(bars, top.map(([i, p]) => ({ label: showChar(tok.chars[i]), value: p })), { max: 1 });
    const [best] = topK(bigram.probs(selected, 0), 1);
    const n = bigram.counts[selected * V + best[0]];
    normal.textContent = `How: divide each count in the "${ch}" row by the row total. "${showChar(tok.chars[best[0]])}" came after "${ch}" ${fmtInt(n)} times out of ${fmtInt(bigram.rowTotals[selected])}, so it gets ${pct(n / bigram.rowTotals[selected])} at temperature 1.`;
    rolls.length = 0;
    rolled.textContent = '';
  }

  function roll() {
    const probs = applyTemperature(bigram.probs(selected, 0), temperature);
    const i = sampleIndex(probs);
    dice.classList.remove('rolling');
    void dice.offsetWidth;
    dice.classList.add('rolling');
    rolls.push(showChar(tok.chars[i]));
    rolled.textContent = `Rolled "${showChar(tok.chars[i])}" (it had ${pct(probs[i])} at temperature ${temperature.toFixed(2)}). All rolls: ${rolls.slice(-30).join(' ')}`;
  }

  // step 3: generate
  const generated = h('pre', { class: 'preview', style: { maxHeight: '220px' }, tabindex: '0', 'aria-live': 'polite' });
  function generate() {
    const start = tok.stoi.has('\n') ? tok.stoi.get('\n') : state.ids[0];
    const ids = bigram.generate(start, 300, temperature);
    generated.textContent = tok.decode(ids.slice(1));
  }

  // step 4: surprise lens over a snippet the model didn't count
  const snippetIds = state.tok.encode(snippet(200));
  const lens = h('div', { class: 'lens', 'aria-label': 'Unseen text shaded by surprise' });
  let worst = null;
  for (let i = 1; i < snippetIds.length; i++) {
    const p = bigram.probs(snippetIds[i - 1])[snippetIds[i]];
    const surprise = -Math.log(p);
    if (!worst || surprise > worst.surprise) worst = { surprise, i };
    const span = shade(h('span', {}, inlineChar(tok.chars[snippetIds[i]])), Math.min(1, surprise / 6));
    lens.append(tipOn(span, () => h('div', {},
      h('div', { class: 'tip-title mono' }, `"${showChar(tok.chars[snippetIds[i - 1]])}" → "${showChar(tok.chars[snippetIds[i]])}"`),
      `The counting model gave this ${pct(p)}.`, h('br'), `Surprise: −log(${p.toFixed(3)}) = ${surprise.toFixed(2)}`)));
  }
  const scale = h('div', { class: 'scale', 'aria-hidden': 'true' }, 'expected',
    h('span', { class: 'scale-bar', style: { background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => sequentialColor(t)).join(',')})` } }), 'surprising');

  root.append(
    bigIdea('The simplest language model: for every character, count which character came next in your text. That table of counts ', h('em', {}, 'is'), ' the entire model. Nothing else is stored.'),
    section('The table',
      h('p', {}, `Each row is a character from your text; each column is what came right after it. Darker means more often. Showing the ${shown.length} most common characters.`),
      lab('Counts: which character follows which',
        heat.el,
        h('p', { class: 'chart-help' }, 'Hover or tap a cell for the exact count; click a row (or focus the table and use the arrow keys and Enter) to use it below. The colors are stretched so that rare pairs still show.'),
        tryThis('Find the row for "q" if your text has one. How many columns are dark?', 'Which character is most likely after a space? After a period?'))),
    section('From counts to dice',
      h('p', {}, 'Divide each count by its row total and you get ', term('probability', 'probabilities'), '. To write text, the model rolls a loaded die using them. That\'s called ', term('sampling'), '.'),
      lab('Roll the die for one row',
        h('div', { class: 'lab-grid inputs-left' },
          h('div', { class: 'stack' },
            h('label', { class: 'field-label', for: 'count-row' }, 'The character before'),
            picker,
            slider({ label: 'Temperature', min: 0.1, max: 2.5, step: 0.05, value: 1, format: (v) => v.toFixed(2), oninput: (v) => { temperature = v; renderRow(); } }),
            h('div', { class: 'row' }, h('button', { class: 'primary', onclick: roll }, 'Roll the die'), dice),
            rolled),
          h('div', {}, rowTitle, bars, normal)),
        h('p', { class: 'muted small' }, 'The ', term('temperature'), ' knob belongs to the die, not the model. Below 1 the favorite wins more often; above 1 the long shots get a chance.'))),
    section('Let it write',
      h('p', {}, 'Start at a line break, roll, append, roll again from the new character, and repeat 300 times. It uses the temperature you set above.'),
      lab('Generate with the counting model',
        h('button', { class: 'primary', onclick: generate }, 'Generate 300 characters'),
        h('div', { style: { marginTop: '12px' } }, generated)),
      h('p', {}, 'Some letter pairs look right, but it\'s mostly nonsense: the model only ever looks one character back.')),
    section('How good is it? Measure the surprise',
      h('p', {}, 'Below is text the model never counted. Each character is shaded by the probability the model gave it: low probability = big surprise = darker color. Hover or tap a character for its numbers.'),
      lab('Surprise on unseen text',
        metricGrid([
          { label: 'Random guessing: loss', value: fmt(state.uniformLoss), hint: `like choosing among ${V} options` },
          { label: 'Counting model: loss', value: fmt(state.bigramLoss), hint: `like choosing among ${options(state.bigramLoss)} · lower is better`, emphasis: true },
        ]),
        scale, lens,
        worst ? h('p', { class: 'muted small', style: { marginTop: '10px' } }, `Most surprising here: "${showChar(tok.chars[snippetIds[worst.i]])}" after "${showChar(tok.chars[snippetIds[worst.i - 1]])}" (surprise ${worst.surprise.toFixed(2)}).`) : null),
      h('p', { style: { marginTop: '12px' } },
        'Average the surprise over everything and you get the ', term('loss'), '. ',
        `Guessing at random among your ${V} characters gives ${fmt(state.uniformLoss)}. The counting model scores ${fmt(state.bigramLoss)}. That's the score your own model will have to beat.`),
      misconception('a language model stores your text and looks things up in it.', 'this model is just the table above. Your text is gone; only the counts remain. Bigger models are the same: a pile of numbers, not a database.'),
      codeBlock('Show me the code: the counting model', Bigram)),
  );
  renderRow();
  generate();
  return null;
}
