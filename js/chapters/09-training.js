import { h, clear, fmt, fmtInt, options, codeFromFile, codeBlock, copyText } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, misconception, note, chapterNumber, metricGrid, statusPill, icon, confirmDialog, prereq } from '../lib/ui.js';
import { LineChart } from '../lib/charts.js';
import { GPT, countParams } from '../gpt/model.js';
import { state, on, startTraining, resumeTraining, pauseTraining, setLearningRate, canTrain } from '../state.js';

export const meta = {
  id: 'training',
  part: 2,
  title: 'Training your GPT',
  promise: 'Press Start and watch your GPT learn your text, one step at a time.',
  minutes: 6,
};

const STATUS = {
  idle: ['idle', 'Not started'],
  training: ['running', 'Training'],
  paused: ['paused', 'Paused'],
  done: ['done', 'Finished'],
  error: ['error', 'Stopped by an error'],
};

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  if (!canTrain()) {
    root.append(prereq('Your text is too short', `There isn't enough text to train on. Pick a longer file or a sample in chapter ${chapterNumber('data')}.`,
      h('a', { class: 'button primary', href: '#/data' }, 'Pick other text', icon('right'))));
    return null;
  }
  const g = state.gpt;
  let selectedStep = null; // null: follow the latest sample

  const statusEl = h('span');
  const actions = h('div', { class: 'row' });
  const errorBox = h('div', { role: 'alert' });
  let shownStatus = null; // buttons are rebuilt only when the status changes, so clicks never land on a replaced button
  const progress = h('div', { class: 'step-progress' });
  const metrics = h('div');
  const interpretation = h('div', { 'aria-live': 'polite' });
  const metaList = h('dl', { class: 'meta-list' });
  const chart = new LineChart({
    height: matchMedia('(max-width: 599px)').matches ? 240 : 300,
    xLabel: 'step',
    yLabel: 'loss',
    onPick: (x) => {
      const e = nearestEval(x);
      if (e) select(e.step);
    },
  });
  const table = h('div', { class: 'table-scroll' });
  const tableBox = h('details', { class: 'more-detail' }, h('summary', {}, 'Show the numbers as a table'), table);
  tableBox.addEventListener('toggle', () => tableBox.open && renderTable());
  const timeline = h('ol', { class: 'samples-timeline', 'aria-label': 'Samples by training step' });
  const current = h('div', { class: 'sample-current' });

  function nearestEval(x) {
    let best = null;
    for (const e of g.evals) if (!best || Math.abs(e.step - x) < Math.abs(best.step - x)) best = e;
    return best;
  }

  function select(stepNum) {
    selectedStep = stepNum;
    renderSamples();
    renderChart();
  }

  async function restart() {
    if (g.step > 0) {
      const ok = await confirmDialog({
        title: 'Restart from random numbers?',
        body: [`Your GPT has trained ${fmtInt(g.step)} steps. Restarting throws that away and starts again from random parameters, with the same size and learning rate.`],
        confirm: 'Restart training',
        cancel: 'Keep training this one',
      });
      if (!ok) return;
    }
    selectedStep = null;
    startTraining();
  }

  function renderActions() {
    const [kind, label] = STATUS[g.status] || STATUS.idle;
    statusEl.replaceChildren(statusPill(kind, g.status === 'idle' ? label : `${label} · step ${fmtInt(g.step)}`));
    if (shownStatus === g.status) return;
    shownStatus = g.status;
    const buttons = [];
    if (g.status === 'idle') {
      buttons.push(h('button', { class: 'primary large', onclick: () => startTraining() }, icon('play'), 'Start training'));
    } else if (g.status === 'training') {
      buttons.push(h('button', { class: 'large', onclick: pauseTraining }, icon('pause'), 'Pause'));
    } else if (g.status === 'paused') {
      buttons.push(h('button', { class: 'primary large', onclick: () => resumeTraining() }, icon('play'), 'Resume'));
    } else if (g.status === 'done') {
      buttons.push(h('button', { class: 'primary large', onclick: () => resumeTraining(1000) }, icon('play'), 'Train 1,000 more steps'));
    }
    if (g.status !== 'idle') buttons.push(h('button', { class: g.status === 'error' ? 'primary' : 'subtle', onclick: restart }, icon('restart'), 'Restart from random…'));
    const hadFocus = actions.contains(document.activeElement);
    clear(actions).append(...buttons);
    if (hadFocus) actions.querySelector('button')?.focus(); // e.g. Pause becomes Resume: stay on it
    errorBox.replaceChildren(g.status === 'error' ? h('p', { class: 'error' }, `Training stopped: ${g.error}. Restart to try again.`) : '');
  }

  function renderProgress() {
    const share = g.maxSteps ? Math.min(1, g.step / g.maxSteps) : 0;
    const left = g.status === 'training' && g.msPerStep ? ((g.maxSteps - g.step) * g.msPerStep) / 1000 : null;
    clear(progress).append(
      h('b', {}, `Step ${fmtInt(g.step)} / ${fmtInt(g.maxSteps)}`),
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Training steps', 'aria-valuemin': 0, 'aria-valuemax': g.maxSteps, 'aria-valuenow': g.step },
        h('span', { style: { width: `${share * 100}%` } })),
      left !== null ? h('span', { class: 'muted small', style: { gridColumn: '2' } }, `About ${left < 90 ? `${Math.max(1, Math.round(left))} s` : `${Math.round(left / 60)} min`} left (estimated from the speed of the last steps)`) : ''); // native append would print null
  }

  function renderMetrics() {
    const lastEval = g.evals[g.evals.length - 1];
    clear(metrics).append(metricGrid([
      { label: 'Training loss (smoothed)', value: g.loss !== null ? fmt(g.loss) : '–', hint: g.loss !== null ? `like choosing among ${options(g.loss)} · lower is better` : 'appears once training starts' },
      { label: 'Validation loss (unseen text)', value: lastEval ? fmt(lastEval.valLoss) : '–', hint: lastEval ? `measured at step ${fmtInt(lastEval.step)}` : 'measured every few seconds', emphasis: true },
      { label: 'Speed', value: g.msPerStep ? `${Math.round(g.msPerStep)} ms` : '–', hint: 'per training step, on this device' },
    ]));
    const reads = g.tokensSeen / state.trainIds.length;
    const params = g.numParams || countParams({ ...g.config, vocabSize: state.tok.size });
    const item = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
    clear(metaList).append(
      item('Parameters', fmtInt(params)),
      item('Layers', g.config.nLayer),
      item('Heads', g.config.nHead),
      item('Context', `${g.config.blockSize} characters`),
      item('Batch', `${g.batchSize} snippets`),
      item('Passes through your text', reads < 10 ? reads.toFixed(2) : fmtInt(reads)));
  }

  // What this checkpoint says, from the measured numbers only.
  function renderInterpretation() {
    const evals = g.evals.filter((e) => e.step > 0);
    const last = evals[evals.length - 1];
    const box = (kind, title, ...body) => h('div', { class: `interpretation ${kind}` }, h('b', {}, title), ...body);
    clear(interpretation);
    if (g.status === 'idle' || !last) {
      interpretation.append(box('', 'Before training', `All ${fmtInt(g.numParams || countParams({ ...g.config, vocabSize: state.tok.size }))} parameters are random. Press Start: the first samples will be gibberish, and both losses start near random guessing (${fmt(state.uniformLoss)}).`));
      return;
    }
    const best = Math.min(...evals.map((e) => e.valLoss));
    if (evals.length > 4 && last.valLoss > best + 0.04 && last.valLoss - last.trainLoss > 0.12) {
      interpretation.append(box('warn', 'It\'s starting to memorize',
        `Loss on your training text keeps falling (${fmt(last.trainLoss)}), but loss on unseen text has gone back up from its best of ${fmt(best)} to ${fmt(last.valLoss)}. The model is learning your file by heart instead of learning patterns: that's `, term('overfitting'), '. Small files make this happen fast; a bigger file or a smaller model helps.'));
    } else if (last.valLoss < state.bigramLoss) {
      interpretation.append(box('good', 'Your GPT beats the counting model',
        `On text it has never seen it scores ${fmt(last.valLoss)}, against ${fmt(state.bigramLoss)} for counting (lower is better). It's using more than one character of context. `,
        h('a', { href: '#/game' }, 'Rematch it in the guessing game →')));
    } else if (last.valLoss < state.uniformLoss - 0.05) {
      interpretation.append(box('', 'Learning',
        `Loss on unseen text is ${fmt(last.valLoss)}: better than random guessing (${fmt(state.uniformLoss)}), not yet better than the counting model (${fmt(state.bigramLoss)}). Keep going.`));
    } else {
      interpretation.append(box('', 'Early days', `Loss on unseen text is ${fmt(last.valLoss)}, still close to random guessing (${fmt(state.uniformLoss)}).`));
    }
  }

  function renderChart() {
    chart.setData({
      series: [
        { name: 'Training loss (smoothed)', color: '--series-1', points: g.curve },
        { name: 'Validation loss (unseen text)', color: '--series-2', points: g.evals.filter((e) => e.step > 0).map((e) => [e.step, e.valLoss]), dots: true },
      ],
      refs: [{ y: state.uniformLoss, label: 'random guessing' }, { y: state.bigramLoss, label: 'counting model' }],
      marks: selectedStep !== null ? [selectedStep] : [],
    });
  }

  function renderTable() {
    if (!tableBox.open) return;
    clear(table).append(h('table', { class: 'data-table' },
      h('caption', { class: 'visually-hidden' }, 'Loss at each checkpoint'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Step'), h('th', { scope: 'col' }, 'Training loss'), h('th', { scope: 'col' }, 'Validation loss'))),
      h('tbody', {}, [...g.evals].reverse().map((e) => h('tr', {}, h('td', {}, fmtInt(e.step)), h('td', {}, fmt(e.trainLoss, 3)), h('td', {}, fmt(e.valLoss, 3)))))));
  }

  function renderSamples() {
    const evals = g.evals;
    const shown = selectedStep === null ? evals[evals.length - 1] : evals.find((e) => e.step === selectedStep) || evals[evals.length - 1];
    clear(current);
    if (!shown) {
      current.append(h('pre', {}, h('span', { class: 'muted' }, 'Samples appear here once training starts.')));
    } else {
      const text = state.tok.decode(shown.sample).trim() || '(only line breaks)';
      const copy = h('button', { type: 'button', class: 'small', onclick: () => copyText(text, copy) }, icon('copy'), 'Copy');
      current.append(
        h('header', {},
          h('span', {}, h('b', {}, `Step ${fmtInt(shown.step)}`), ` · validation loss ${fmt(shown.valLoss)} · temperature 0.8`, selectedStep === null ? ' · latest' : ''),
          h('span', { class: 'row' },
            selectedStep !== null ? h('button', { type: 'button', class: 'small', onclick: () => select(null) }, 'Follow latest') : null,
            copy)),
        h('pre', { tabindex: '0' }, text));
    }
    clear(timeline).append(...[...evals].reverse().map((e) => h('li', {}, h('button', {
      type: 'button',
      class: 'sample-entry',
      'aria-pressed': e === shown ? 'true' : 'false',
      onclick: () => select(e.step),
    }, h('b', {}, `Step ${fmtInt(e.step)}`), h('span', {}, `loss ${fmt(e.valLoss)}`), h('small', {}, state.tok.decode(e.sample).replace(/\s+/g, ' ').trim().slice(0, 60))))));
  }

  let queued = false;
  const refresh = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      renderActions();
      renderProgress();
      renderMetrics();
      renderChart();
    });
  };

  const lrSlider = slider({
    label: 'Learning rate (applies right away)',
    min: -4, max: -1.7, step: 0.05,
    value: Math.log10(g.lr),
    format: (v) => Math.pow(10, v).toFixed(4),
    oninput: (v) => setLearningRate(Math.pow(10, v)),
  });

  root.append(
    bigIdea(`Training is the loop from chapter ${chapterNumber('learning')} (guess, measure the surprise, nudge), repeated thousands of times. Your GPT starts out writing gibberish and ends up writing text that looks like yours.`),
    section('Watch it learn',
      lab({ title: 'Training console', status: statusEl, className: 'console' },
        h('div', { class: 'console-actions' }, actions, lrSlider),
        errorBox,
        progress,
        metrics,
        h('div', { class: 'loss-chart' }, chart.el),
        h('p', { class: 'chart-help' }, 'Loss: lower is better. The solid line is the smoothed loss on the text it trains on; the dotted line with dots is loss on the last 10% of your file, which it never trains on. Hover, tap, or focus the chart and use the arrow keys for exact values; click or press Enter to read what the model wrote at that moment.'),
        tableBox,
        interpretation,
        h('div', { style: { marginTop: '14px' } }, metaList),
        h('p', { class: 'muted small', style: { marginTop: '6px' } }, `The size is fixed while a model trains: change it in chapter ${chapterNumber('machine')}, which restarts training. Training keeps running while you read other chapters; the Activity button in the header shows it.`))),
    section('What it writes as it learns',
      h('p', {}, 'Every few seconds the model writes a sample (temperature 0.8, starting from a line break). Early samples are gibberish because the parameters start random; watch spelling, then words, then structure appear.'),
      lab('Sample history',
        h('div', { class: 'samples-layout' }, current, timeline))),
    section('What happens in one step',
      h('ol', {},
        h('li', {}, `Pick ${g.batchSize} random snippets of ${g.config.blockSize + 1} characters from your text (a "batch").`),
        h('li', {}, `Run the model on them. At every position it predicts the next character: that's ${fmtInt(g.batchSize * g.config.blockSize)} guesses per step.`),
        h('li', {}, 'Average the surprise of all those guesses: the ', term('loss'), '.'),
        h('li', {}, 'Work backwards through the model to find the ', term('gradient'), ' of each of its ', fmtInt(countParams({ ...g.config, vocabSize: state.tok.size })), ' parameters: which way to nudge it.'),
        h('li', {}, 'Nudge every parameter a tiny step in the direction that lowers the loss. (It uses a smarter nudge rule called Adam.)')),
      h('p', {}, 'If the training loss keeps dropping while the ', term('validation'), ' loss rises, the model is memorizing instead of learning.'),
      misconception('chatbots learn from you while you talk to them.', 'learning only happens in a loop like this one, before the model is released. Once training stops, every parameter is frozen. Using a model never changes it.'),
      tryThis(
        'Drag the learning rate to the far right and watch the loss. Then far left.',
        'Restart from random and read the very first sample: that\'s a model with random parameters.',
        'With the café handbook sample (tiny), watch the validation dots: it memorizes within a minute.',
      ),
      note('This is a real GPT, trained on your device\'s processor with plain JavaScript. The smallest GPT-2 (2019) has the same structure with about 2,000 times more parameters, and was trained on about 40 GB of text using many GPUs.'),
      codeFromFile('Show me the code: one training step', 'js/gpt/worker.js', ['trainStep']),
      codeBlock('Show me the code: the nudge (Adam)', GPT.prototype.update)),
  );

  renderActions();
  renderProgress();
  renderMetrics();
  renderChart();
  renderSamples();
  renderInterpretation();
  const offs = [
    on('gpt', refresh),
    on('gpt-eval', () => {
      renderSamples();
      renderInterpretation();
      renderTable();
      refresh();
    }),
  ];
  return () => offs.forEach((off) => off());
}
