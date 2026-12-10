// Everything the chapters share: your text, the tokenizer, the counting model,
// and the GPT training in the background. Chapters listen for changes with on().
import { CharTokenizer } from './lib/tokenizer.js';
import { Bigram } from './lib/bigram.js';
import { Trainer } from './gpt/client.js';
import { countParams } from './gpt/model.js';
import { load, save, forget } from './lib/store.js';

export const PRESETS = {
  tiny: { name: 'Tiny', nLayer: 1, nHead: 2, nEmbd: 32, blockSize: 16 },
  small: { name: 'Small', nLayer: 2, nHead: 4, nEmbd: 48, blockSize: 32 },
  medium: { name: 'Medium', nLayer: 3, nHead: 4, nEmbd: 64, blockSize: 64 },
};

export const state = {
  data: null, // { name, text, kind, sampleId, truncated }
  tok: null,
  ids: null,
  trainIds: null,
  valIds: null,
  bigram: null,
  bigramLoss: null,
  uniformLoss: null,
  gpt: {
    config: { ...PRESETS.small },
    batchSize: 16,
    lr: 3e-3,
    maxSteps: 2000,
    numParams: 0,
    status: 'idle', // idle | training | paused | done | error
    error: null,
    step: 0,
    loss: null,
    msPerStep: 0,
    tokensSeen: 0,
    curve: [], // [step, smoothed training loss]
    evals: [], // { step, trainLoss, valLoss, sample: [ids] }
    runId: 0,
  },
  visited: new Set(),
};

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

export function emit(event, detail) {
  for (const fn of listeners.get(event) || []) fn(detail);
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
export function setData(data) {
  useData(data);
  save('data', data);
  emit('data', data);
  resetTraining();
}

function useData(data) {
  state.data = data;
  state.tok = new CharTokenizer(data.text);
  state.ids = state.tok.encode(data.text);
  const n = state.ids.length;
  const nVal = Math.max(Math.floor(n * 0.1), Math.min(n >> 1, 70));
  state.trainIds = state.ids.subarray(0, n - nVal);
  state.valIds = state.ids.subarray(n - nVal);
  state.bigram = new Bigram(state.trainIds, state.tok.size);
  state.bigramLoss = state.bigram.loss(state.valIds);
  state.uniformLoss = Math.log(state.tok.size);
}

export function markVisited(id) {
  state.visited.add(id);
  save('visited', [...state.visited]);
}

// A piece of text the model never trained on, starting at the beginning of a line.
export function snippet(length) {
  const ids = state.valIds.length > length + 2 ? state.valIds : state.ids;
  const nl = state.tok.stoi.get('\n');
  let start = 0;
  for (let i = 0; i < Math.min(ids.length - length, 400); i++) {
    if (ids[i] === nl) {
      start = i + 1;
      break;
    }
  }
  return state.tok.decode(ids.slice(start, start + length));
}

export function canTrain() {
  return state.ids && state.ids.length > 4 * (state.gpt.config.blockSize + 2);
}

// ---------------------------------------------------------------------------
// The GPT trainer (lives in a Web Worker)
// ---------------------------------------------------------------------------
let trainer = null;

function getTrainer() {
  if (trainer) return trainer;
  trainer = new Trainer();
  const g = state.gpt;
  trainer.on('ready', (msg) => {
    g.numParams = msg.numParams;
    emit('gpt', g);
  });
  trainer.on('progress', (msg) => {
    g.step = msg.step;
    g.loss = msg.loss;
    g.msPerStep = msg.msPerStep;
    g.tokensSeen = msg.tokensSeen;
    if (msg.loss !== null && msg.step > 0) {
      const last = g.curve[g.curve.length - 1];
      if (!last || msg.step - last[0] >= 5) g.curve.push([msg.step, msg.loss]);
    }
    // the worker knows best whether it is running
    if (msg.running) g.status = 'training';
    else if (g.status === 'training') g.status = msg.step >= msg.maxSteps ? 'done' : 'paused';
    emit('gpt', g);
  });
  trainer.on('eval', (msg) => {
    g.evals.push({ step: msg.step, trainLoss: msg.trainLoss, valLoss: msg.valLoss, sample: msg.sample });
    emit('gpt-eval', g);
    if (performance.now() - lastSaved > SAVE_EVERY_MS) checkpoint();
  });
  trainer.on('done', () => {
    g.status = 'done';
    emit('gpt', g);
    checkpoint();
  });
  trainer.on('error', (msg) => {
    console.error('Training worker error:', msg.message);
    g.status = 'error';
    g.error = msg.message || 'The training worker stopped unexpectedly.';
    emit('gpt', g);
  });
  return trainer;
}

// New text means a new, untrained GPT. Training starts when the learner presses
// Start in the training chapter, after the chapters that explain what a GPT is.
function resetTraining() {
  if (trainer) {
    trainer.terminate();
    trainer = null;
  }
  const g = state.gpt;
  Object.assign(g, { status: 'idle', error: null, numParams: 0, step: 0, loss: null, msPerStep: 0, tokensSeen: 0, maxSteps: 2000, curve: [], evals: [] });
  g.runId++;
  forget('gpt');
  emit('gpt', g);
}

export function startTraining({ config = state.gpt.config, autoStart = true } = {}) {
  if (!state.ids) return;
  const g = state.gpt;
  setConfig(config);
  if (!canTrain()) {
    g.status = 'idle';
    emit('gpt', g);
    return;
  }
  // a new run replaces the old worker, so there is never more than one training job
  if (trainer) {
    trainer.terminate();
    trainer = null;
  }
  g.error = null;
  g.numParams = countParams({ ...g.config, vocabSize: state.tok.size });
  g.step = 0;
  g.loss = null;
  g.curve = [];
  g.evals = [];
  g.tokensSeen = 0;
  g.runId++;
  forget('gpt');
  lastSaved = -Infinity; // save the new run at its first checkpoint
  initWorker();
  g.status = autoStart ? 'training' : 'paused';
  if (autoStart) trainer.send('start');
  emit('gpt', g);
}

// Start the worker on the current text, either from random numbers or from a saved run.
function initWorker(restore = null) {
  const g = state.gpt;
  getTrainer().send('init', {
    restore,
    trainIds: state.trainIds,
    valIds: state.valIds,
    vocabSize: state.tok.size,
    newlineId: state.tok.stoi.has('\n') ? state.tok.stoi.get('\n') : -1,
    config: {
      nLayer: g.config.nLayer,
      nHead: g.config.nHead,
      nEmbd: g.config.nEmbd,
      blockSize: g.config.blockSize,
    },
    batchSize: g.batchSize,
    lr: g.lr,
    maxSteps: g.maxSteps,
  });
}

export function resumeTraining(extraSteps = 0) {
  const g = state.gpt;
  if (!trainer || !state.ids || g.status === 'training' || g.status === 'error') return;
  if (extraSteps) g.maxSteps = Math.max(g.maxSteps, g.step + extraSteps);
  g.status = 'training';
  trainer.send('start', { maxSteps: g.maxSteps });
  emit('gpt', g);
}

export function pauseTraining() {
  if (!trainer) return;
  state.gpt.status = 'paused';
  trainer.send('pause');
  emit('gpt', state.gpt);
  checkpoint();
}

export function setLearningRate(lr) {
  state.gpt.lr = lr;
  saveSettings();
  if (trainer) trainer.send('setLr', { lr });
}

// The GPT's size, chosen in the attention chapter. It's used for the next training run.
export function setConfig(config) {
  state.gpt.config = { ...config };
  saveSettings();
}

function saveSettings() {
  save('gpt-settings', { config: state.gpt.config, lr: state.gpt.lr });
}

export function gptReady() {
  return trainer !== null && state.gpt.numParams > 0 && state.gpt.evals.length > 0;
}

export function askGPT(type, payload) {
  return getTrainer().request(type, payload);
}

// ---------------------------------------------------------------------------
// Saving and restoring, so a reload picks up where you left off
// ---------------------------------------------------------------------------
const SAVE_EVERY_MS = 10_000; // while training, save at most this often
let lastSaved = -Infinity;

// Save the GPT: its numbers, the optimizer's running averages, and its history.
async function checkpoint() {
  const g = state.gpt;
  if (!trainer || !g.numParams) return;
  const run = g.runId;
  lastSaved = performance.now();
  try {
    const weights = await trainer.request('snapshot');
    if (run !== g.runId) return; // training was reset while we waited
    save('gpt', {
      config: g.config, numParams: g.numParams, step: weights.step, loss: g.loss, maxSteps: weights.maxSteps,
      tokensSeen: weights.tokensSeen, curve: g.curve, evals: g.evals, status: g.status, weights,
    });
  } catch {
    // the worker was stopped (new text or a fresh start): nothing to save
  }
}

// Closing or reloading the tab: save what we can. Training resumes paused after a reload.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.gpt.status === 'training') checkpoint();
});

function restore() {
  const settings = load('gpt-settings');
  if (settings) Object.assign(state.gpt, { config: { ...settings.config }, lr: settings.lr });
  for (const id of load('visited') || []) state.visited.add(id);
  const data = load('data');
  if (!data) return;
  useData(data);
  const saved = load('gpt');
  if (!saved || saved.numParams !== countParams({ ...saved.config, vocabSize: state.tok.size })) return;
  state.gpt.config = { ...saved.config };
  if (!canTrain()) return;
  Object.assign(state.gpt, {
    numParams: saved.numParams, step: saved.step, loss: saved.loss, maxSteps: saved.maxSteps,
    tokensSeen: saved.tokensSeen, curve: saved.curve, evals: saved.evals, status: saved.status === 'done' ? 'done' : 'paused',
  });
  lastSaved = performance.now();
  initWorker(saved.weights);
}
restore();
