// One Activity control in the header, for work that keeps going while you read
// other chapters: your GPT training, and model downloads. It replaces the old
// floating mini-players, so nothing covers the page. It hides when nothing is
// going on, and on the chapter that already shows that job's own controls.
import { h, fmt, fmtInt } from './lib/dom.js';
import { icon, statusPill, announce } from './lib/ui.js';
import { state, on, pauseTraining, resumeTraining } from './state.js';
import { llm } from './real/llm.js';
import { rag } from './real/rag.js';

// Chapters that show a job's progress and controls themselves.
const SHOWN_ON = {
  gpt: ['training'],
  llm: ['download', 'sampler', 'chat', 'ask'],
  rag: ['embed', 'ask'],
};

export function installActivity(root) {
  let route = null;
  const button = h('button', {
    type: 'button',
    class: 'activity-button',
    'aria-expanded': 'false',
    'aria-controls': 'activity-panel',
    hidden: true,
  });
  const panel = h('div', { id: 'activity-panel', class: 'activity-panel', role: 'region', 'aria-label': 'Activity', hidden: true });
  root.append(button, panel);

  function setOpen(open, { focusButton = false } = {}) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (!open && focusButton) button.focus();
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(panel.hidden);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !root.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false, { focusButton: true });
  });
  panel.addEventListener('click', (e) => {
    if (e.target.closest('a')) setOpen(false); // going to the job's chapter
  });

  // ---- the jobs, from real state only
  function gptJob() {
    const g = state.gpt;
    if (!state.data || !g.numParams || !['training', 'paused', 'error'].includes(g.status)) return null;
    const training = g.status === 'training';
    return {
      key: 'gpt',
      title: 'Your tiny GPT',
      href: '#/training',
      kind: training ? 'running' : g.status === 'error' ? 'error' : 'paused',
      label: training ? 'Training' : g.status === 'error' ? 'Stopped by an error' : 'Paused',
      short: training ? `Training ${fmtInt(g.step)}/${fmtInt(g.maxSteps)}` : g.status === 'error' ? 'Training error' : 'Training paused',
      detail: `Step ${fmtInt(g.step)} of ${fmtInt(g.maxSteps)}${g.loss !== null ? ` · training loss ${fmt(g.loss)} (lower is better)` : ''}`,
      progress: g.maxSteps ? g.step / g.maxSteps : null,
      action: g.status === 'error' ? null : h('button', {
        type: 'button',
        class: 'small',
        onclick: () => (training ? pauseTraining() : resumeTraining()),
      }, icon(training ? 'pause' : 'play'), training ? 'Pause' : 'Resume'),
    };
  }

  function llmJob() {
    if (!['loading', 'error'].includes(llm.status)) return null;
    const name = llm.modelInfo?.name || 'Real LLM';
    const loading = llm.status === 'loading';
    return {
      key: 'llm',
      title: name,
      href: '#/download',
      kind: loading ? 'running' : 'error',
      label: loading ? 'Downloading' : 'Failed to load',
      short: loading ? `Downloading ${Math.round(llm.progress * 100)}%` : 'Download failed',
      detail: loading ? `${Math.round(llm.progress * 100)}% downloaded. It keeps going while you read other chapters.` : `${llm.error || 'Something went wrong.'} Retry from chapter 12.`,
      progress: loading ? llm.progress : null,
    };
  }

  function ragJob() {
    if (!['loading', 'error'].includes(rag.status)) return null;
    const loading = rag.status === 'loading';
    return {
      key: 'rag',
      title: 'Embedding model',
      href: '#/embed',
      kind: loading ? 'running' : 'error',
      label: loading ? 'Downloading' : 'Failed to load',
      short: loading ? `Embedder ${Math.round(rag.progress * 100)}%` : 'Embedder failed',
      detail: loading ? `${Math.round(rag.progress * 100)}% of 23 MB downloaded.` : `${rag.error || 'Something went wrong.'} Retry from chapter 15.`,
      progress: loading ? rag.progress : null,
    };
  }

  function render() {
    const jobs = [gptJob(), llmJob(), ragJob()].filter((j) => j && !SHOWN_ON[j.key].includes(route));
    button.hidden = !jobs.length;
    if (!jobs.length) {
      setOpen(false);
      return;
    }
    const running = jobs.some((j) => j.kind === 'running');
    const failed = jobs.some((j) => j.kind === 'error');
    button.className = `activity-button${running ? ' is-running' : ''}${failed ? ' is-error' : ''}`;
    const summary = jobs.length === 1 ? jobs[0].short : `${jobs.length} activities`;
    button.replaceChildren(icon(failed ? 'alert' : 'pulse'), h('span', { class: 'activity-text' }, summary),
      jobs.length > 1 ? h('span', { class: 'activity-count', 'aria-hidden': 'true' }, jobs.length) : ''); // native replaceChildren would print null
    button.setAttribute('aria-label', `Activity: ${jobs.map((j) => `${j.title}, ${j.label}`).join('; ')}`);
    panel.replaceChildren(
      h('h2', { class: 'activity-title' }, 'Activity'),
      ...jobs.map((j) => h('div', { class: 'job' },
        h('div', { class: 'job-head' }, h('a', { href: j.href }, j.title, icon('right')), statusPill(j.kind, j.label)),
        h('p', { class: 'job-detail' }, j.detail),
        j.progress !== null ? h('div', {
          class: 'progress',
          role: 'progressbar',
          'aria-label': `${j.title} progress`,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': Math.round(j.progress * 100),
        }, h('span', { style: { width: `${Math.min(100, j.progress * 100)}%` } })) : null,
        j.action ? h('div', { class: 'row' }, j.action) : null)),
      h('p', { class: 'muted small' }, 'Everything runs on this device. Downloads can\'t be paused, and keep going while you read.'));
  }

  // Say the moments that matter, once: not every step.
  let last = { gpt: state.gpt.status, llm: llm.status, rag: rag.status };
  function announceChanges() {
    const now = { gpt: state.gpt.status, llm: llm.status, rag: rag.status };
    if (last.gpt === 'training' && now.gpt === 'done') announce(`Training finished at step ${fmtInt(state.gpt.step)}.`);
    if (now.gpt === 'error' && last.gpt !== 'error') announce('Training stopped because of an error.', { assertive: true });
    if (last.llm === 'loading' && now.llm === 'ready') announce(`${llm.modelInfo.name} is ready, running ${llm.deviceLabel}.`);
    if (last.llm === 'loading' && now.llm === 'error') announce(`Couldn't load ${llm.modelInfo?.name || 'the model'}.`, { assertive: true });
    if (last.rag === 'loading' && now.rag === 'ready') announce('The embedding model is ready.');
    last = now;
  }

  let queued = false;
  const queue = () => {
    announceChanges();
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      render();
    });
  };
  on('data', queue);
  on('gpt', queue);
  on('llm', queue);
  on('rag', queue);

  return {
    setRoute(id) {
      route = id;
      setOpen(false);
      queue();
    },
  };
}
