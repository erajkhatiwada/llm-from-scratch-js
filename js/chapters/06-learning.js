import { h, showChar, fmt, pct, showTip, hideTip, codeBlock } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, segmented, chapterNumber, statusPill } from '../lib/ui.js';
import { Heatmap, LineChart } from '../lib/charts.js';
import { TableLearner } from '../lib/table-learner.js';
import { state } from '../state.js';

export const meta = {
  id: 'learning',
  part: 2,
  title: 'How learning works',
  promise: 'Watch a model learn by trial and error instead of counting.',
  minutes: 5,
};

const PHASES = () => ['1 · Guess', ['2 · Measure the surprise (', term('cross-entropy'), ')'], '3 · Find the blame', '4 · Nudge'];

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const { tok, bigram } = state;
  const V = tok.size;
  const shown = tok.counts.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0]).slice(0, Math.min(20, V)).map(([, i]) => i);
  const labels = shown.map((i) => showChar(tok.chars[i]));

  let learner = new TableLearner(bigram);
  const best = learner.countingLoss();
  let lr = 50;
  let view = 'probs';
  let playing = false;
  let raf = 0;
  let curve = [];

  const heat = new Heatmap({
    rowLabels: labels,
    colLabels: labels,
    cell: 20,
    rowTitle: 'this character…',
    colTitle: '…is followed by this one',
    onHover: (r, c, e) => {
      const i = shown[r] * V + shown[c];
      const counted = bigram.rowTotals[shown[r]] ? bigram.counts[i] / bigram.rowTotals[shown[r]] : 0;
      showTip(e, h('div', {},
        h('div', { class: 'tip-title mono' }, `"${labels[r]}" → "${labels[c]}"`),
        `Learned so far: ${pct(learner.probs[i])}`, h('br'),
        `Counted (the target): ${pct(counted)}`, h('br'),
        `Nudge: ${learner.grad[i] > 0 ? 'push down' : learner.grad[i] < 0 ? 'push up' : 'none'}`));
    },
  });

  const chart = new LineChart({ height: 220, xLabel: 'step', yLabel: 'loss' });
  const cycle = h('ol', { class: 'cycle', 'aria-label': 'The four steps of learning' }, PHASES().map((p) => h('li', {}, p)));
  const status = h('p', { class: 'muted', role: 'status' });
  const labStatus = h('span');
  const playButton = h('button', { class: 'primary', onclick: togglePlay }, '▶ Play');
  const stepButton = h('button', { onclick: slowStep }, 'One step, slowly');

  function heatValues() {
    const values = new Float32Array(shown.length * shown.length);
    shown.forEach((a, r) => shown.forEach((b, c) => {
      const i = a * V + b;
      // gradient > 0 (red): predicted too often, push down. < 0 (blue): push up.
      values[r * shown.length + c] = view === 'probs' ? learner.probs[i] : learner.grad[i];
    }));
    return values;
  }

  function draw() {
    heat.diverging = view === 'grad';
    heat.gamma = 0.5;
    heat.setData(heatValues());
    chart.setData({
      series: [{ name: 'Loss', color: '--series-1', points: curve }],
      refs: [{ y: Math.log(V), label: 'random guessing' }, { y: best, label: 'counting (the best possible)' }],
    });
    const last = curve[curve.length - 1];
    status.textContent = last
      ? `Step ${learner.steps}: loss ${fmt(last[1], 3)} · counting gets ${fmt(best, 3)} · gap ${fmt(last[1] - best, 3)} (lower is better)`
      : 'Step 0: every next character is equally likely. Press Play.';
    labStatus.replaceChildren(statusPill(playing ? 'running' : learner.steps ? 'paused' : 'idle', playing ? `Learning · step ${learner.steps}` : `Step ${learner.steps}`));
  }

  function highlight(phase) {
    [...cycle.children].forEach((el, i) => {
      el.classList.toggle('on', i === phase);
      if (i === phase) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });
  }

  function oneStep() {
    const loss = learner.trainStep(lr);
    curve.push([learner.steps, loss]);
  }

  function togglePlay() {
    playing = !playing;
    playButton.textContent = playing ? '⏸ Pause' : '▶ Play';
    if (playing) loop();
    else {
      cancelAnimationFrame(raf);
      highlight(-1);
      draw();
    }
  }

  function loop() {
    if (!playing) return;
    oneStep();
    oneStep();
    highlight(learner.steps % 4);
    draw();
    if (learner.steps >= 600) {
      togglePlay();
      return;
    }
    raf = requestAnimationFrame(loop);
  }

  // Walk through the four phases one at a time.
  async function slowStep() {
    if (playing) togglePlay();
    stepButton.disabled = true;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    highlight(0);
    learner.guess();
    view = 'probs';
    viewToggle.replaceWith(viewToggle = makeToggle());
    draw();
    await wait(700);
    highlight(1);
    const loss = learner.loss();
    curve.push([learner.steps + 1, loss]);
    draw();
    await wait(700);
    highlight(2);
    learner.blame();
    view = 'grad';
    viewToggle.replaceWith(viewToggle = makeToggle());
    draw();
    await wait(1100);
    highlight(3);
    learner.nudge(lr);
    learner.guess();
    learner.steps++;
    view = 'probs';
    viewToggle.replaceWith(viewToggle = makeToggle());
    draw();
    await wait(500);
    highlight(-1);
    stepButton.disabled = false;
  }

  function reset() {
    if (playing) togglePlay();
    learner = new TableLearner(bigram);
    curve = [];
    draw();
  }

  const makeToggle = () => segmented([['probs', 'Probabilities'], ['grad', 'Nudges (the gradient)']], view, (v) => {
    view = v;
    draw();
  }, { label: 'What the table shows' });
  let viewToggle = makeToggle();

  root.append(
    bigIdea('Counting only works for the tiny table model. Bigger models learn a different way: start with random numbers, measure how surprised the model is (its ', term('cross-entropy'), '), work out which way each number should move, and nudge it a little. Repeat. This loop is how ChatGPT, and every other neural network, is trained.'),
    section('Learn the table instead of counting it',
      h('p', {}, `The same kind of table as in chapter ${chapterNumber('counting')}, made a different way. There, the counting model read your text once, counted every pair of neighboring characters, divided, and was done: no learning. Here the table starts blank (every character equally likely) and has to `, h('em', {}, 'learn'), ' its numbers by playing the guessing game on your text, step after step.'),
      lab({ title: 'Watch a table learn', status: labStatus },
        h('div', { class: 'toolbar' },
          playButton, stepButton, h('button', { onclick: reset }, 'Reset'), viewToggle,
          slider({ label: 'Learning rate (nudge size)', min: 5, max: 400, step: 5, value: lr, oninput: (v) => { lr = v; } })),
        cycle,
        status,
        h('div', { class: 'grid-2' }, heat.el, chart.el),
        h('p', { class: 'chart-help' }, 'Play runs real learning steps, two per frame. "One step, slowly" runs the same computation for one step, pausing between the four parts so you can watch each one; the pauses are only for viewing.'),
        tryThis(
          'Set the learning rate to 400 and press Reset, then Play. Steps that are too big overshoot and the loss jumps around.',
          'Set it to 5. It still learns, just slowly. Picking the learning rate is a real part of training big models.',
        ))),
    section('The four steps',
      h('ol', {},
        h('li', {}, h('b', {}, 'Guess. '), 'Turn the current numbers into probabilities for every next character.'),
        h('li', {}, h('b', {}, 'Measure the surprise (', term('cross-entropy'), '). '), 'For every pair of neighboring characters in your text, take the probability the table gave the second one, and turn it into surprise: -log(probability). Average them all. That\'s the ', term('loss'), '.'),
        h('li', {}, h('b', {}, 'Find the blame. '), 'For every number, work out whether raising it would raise or lower the surprise (cross-entropy), and by how much. That\'s the ', term('gradient'), '. Switch to "Nudges" to see it: red cells get pushed down (predicted too often), blue cells get pushed up (happened more than predicted).'),
        h('li', {}, h('b', {}, 'Nudge. '), 'Move every number a small step against its gradient: new number = old number − ', term('learning rate'), ' × gradient. The learning rate sets how big the step is. Here it\'s 50 to start, because these gradients are tiny; your GPT uses about 0.003. Each model needs its own.')),
      h('p', {}, `Watch the loss fall toward the dashed "counting" line: by learning, the model rediscovers the table you got by counting. But this recipe also works where counting can't, like for the GPT you'll build next, with tens of thousands of numbers wired together. You'll train it this way in chapter ${chapterNumber('training')}.`),
      codeBlock('Show me the code: learning the table', learner.constructor)),
  );
  draw();
  return () => {
    playing = false;
    cancelAnimationFrame(raf);
  };
}
