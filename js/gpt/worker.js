// Runs the tiny GPT in a background thread, so the page stays smooth while it trains.
// The page talks to it with messages: init, start, pause, inspect, generate...
import { GPT, makeRng } from './model.js';
import { softmax, sampleIndex, topK } from '../lib/sampling.js';

let model = null;
let config = null;
let trainIds = null;
let valIds = null;
let batchSize = 16;
let lr = 3e-3;
let maxSteps = 2000;
let running = false;
let loopActive = false;
let rng = makeRng(1);
let inputs = null;
let targets = null;
let emaLoss = null;
let tokensSeen = 0;
let stepMs = 0;
let lastEvalTime = 0;
let lastProgress = 0;

const EARLY_EVALS = new Set([10, 25, 50, 100, 150, 200, 300]);

function fillBatch(data, rand, B, T) {
  for (let b = 0; b < B; b++) {
    const off = Math.floor(rand() * (data.length - T - 1));
    for (let t = 0; t < T; t++) {
      inputs[b * T + t] = data[off + t];
      targets[b * T + t] = data[off + t + 1];
    }
  }
}

// One step of learning: guess, measure the surprise, work out the blame, nudge.
function trainStep() {
  const T = config.blockSize;
  fillBatch(trainIds, rng.next, batchSize, T);
  const loss = model.forward(inputs, targets, batchSize, T); // 1. guess
  model.zeroGrad();
  model.backward(); // 2. which way should each weight move?
  model.clipGradients(1);
  model.update(lr); // 3. nudge every weight a little
  tokensSeen += batchSize * T;
  return loss;
}

// Average loss over a fixed set of batches, so the curve is comparable over time.
function evalLoss(data) {
  const evalRng = makeRng(99);
  const T = config.blockSize;
  let sum = 0;
  const batches = 4;
  for (let i = 0; i < batches; i++) {
    fillBatch(data, evalRng.next, batchSize, T);
    sum += model.forward(inputs, targets, batchSize, T);
  }
  return sum / batches;
}

function generate(promptIds, n, temperature, rand) {
  const T = config.blockSize;
  const ids = Array.from(promptIds);
  const out = [];
  for (let k = 0; k < n; k++) {
    const ctx = ids.slice(-T);
    model.forward(Int32Array.from(ctx), null, 1, ctx.length);
    const raw = model.probsAt(ctx.length - 1);
    const probs = softmax(model.logitsAt(ctx.length - 1), temperature);
    const id = sampleIndex(probs, rand);
    out.push({ id, p: raw[id], top: topK(raw, 5) });
    ids.push(id);
  }
  return out;
}

function sampleStart() {
  // start samples at a line break if the text has them, otherwise at a random spot
  const nl = config.newlineId;
  if (nl >= 0) return [nl];
  return [trainIds[Math.floor(rng.next() * trainIds.length)]];
}

function doEval() {
  const step = model.step;
  const trainLoss = evalLoss(trainIds);
  const valLoss = evalLoss(valIds);
  const sample = generate(sampleStart(), 160, 0.8, makeRng(step + 5).next).map((t) => t.id);
  lastEvalTime = performance.now();
  postMessage({ type: 'eval', step, trainLoss, valLoss, sample });
}

function postProgress(force = false) {
  const now = performance.now();
  if (!force && now - lastProgress < 150) return;
  lastProgress = now;
  postMessage({
    type: 'progress',
    step: model.step,
    loss: emaLoss,
    tokensSeen,
    msPerStep: stepMs,
    running,
    maxSteps,
  });
}

async function loop() {
  loopActive = true;
  while (running) {
    const sliceStart = performance.now();
    while (running && performance.now() - sliceStart < 40) {
      const t0 = performance.now();
      const loss = trainStep();
      const ms = performance.now() - t0;
      stepMs = stepMs ? 0.9 * stepMs + 0.1 * ms : ms;
      emaLoss = emaLoss === null ? loss : 0.95 * emaLoss + 0.05 * loss;
      const step = model.step;
      if (EARLY_EVALS.has(step) || performance.now() - lastEvalTime > 4000) {
        doEval();
        break;
      }
      if (step >= maxSteps) {
        running = false;
        doEval();
        postMessage({ type: 'done', step });
      }
    }
    postProgress();
    await new Promise((r) => setTimeout(r, 0)); // let other messages in
  }
  loopActive = false;
  postProgress(true);
}

const handlers = {
  init(msg) {
    running = false;
    config = { ...msg.config, vocabSize: msg.vocabSize, newlineId: msg.newlineId };
    model = new GPT(config, { seed: msg.seed ?? 1337 });
    trainIds = msg.trainIds;
    valIds = msg.valIds;
    batchSize = msg.batchSize;
    lr = msg.lr;
    maxSteps = msg.maxSteps ?? 2000;
    rng = makeRng(msg.seed ?? 1);
    inputs = new Int32Array(batchSize * config.blockSize);
    targets = new Int32Array(batchSize * config.blockSize);
    emaLoss = null;
    tokensSeen = 0;
    stepMs = 0;
    if (msg.restore) {
      // carry on from a saved run (see snapshot): its history is already on the page
      const r = msg.restore;
      model.params.set(r.params);
      model.m.set(r.m);
      model.v.set(r.v);
      model.step = r.step;
      emaLoss = r.emaLoss;
      tokensSeen = r.tokensSeen;
      lastEvalTime = performance.now();
      postMessage({ type: 'ready', numParams: model.numParams, config });
      return;
    }
    postMessage({ type: 'ready', numParams: model.numParams, config });
    doEval();
  },
  start(msg) {
    if (!model) return;
    if (msg.maxSteps) maxSteps = msg.maxSteps;
    running = true;
    if (!loopActive) loop();
  },
  pause() {
    running = false;
    postProgress(true);
  },
  setLr(msg) {
    lr = msg.lr;
  },
  // Everything needed to carry on training later: the weights, the optimizer's
  // running averages, and how far along we are.
  snapshot() {
    return { params: model.params.slice(), m: model.m.slice(), v: model.v.slice(), step: model.step, emaLoss, tokensSeen, maxSteps };
  },
  // Run the model on some text and report what happened inside.
  inspect(msg) {
    const T = config.blockSize;
    const ids = Array.from(msg.ids).slice(-T);
    const t = ids.length;
    model.forward(Int32Array.from(ids), null, 1, t);
    const attention = [];
    for (let l = 0; l < config.nLayer; l++) {
      for (let hd = 0; hd < config.nHead; hd++) attention.push(model.attentionMatrix(l, hd));
    }
    // probability the model gave to each character that really came next
    const nextProbs = new Float32Array(Math.max(0, t - 1));
    for (let i = 0; i < t - 1; i++) nextProbs[i] = model.probsAt(i)[ids[i + 1]];
    return { t, ids, attention, probs: model.probsAt(t - 1), nextProbs };
  },
  generate(msg) {
    return { tokens: generate(msg.ids, msg.n, msg.temperature, makeRng(msg.seed ?? Date.now()).next) };
  },
  embeddings() {
    return { wte: model.p.wte.slice(), V: config.vocabSize, C: config.nEmbd };
  },
  predict(msg) {
    const T = config.blockSize;
    return {
      probs: msg.contexts.map((ctx) => {
        const ids = Array.from(ctx).slice(-T);
        model.forward(Int32Array.from(ids), null, 1, ids.length);
        return model.probsAt(ids.length - 1);
      }),
    };
  },
};

self.onmessage = (e) => {
  const msg = e.data;
  const handler = handlers[msg.type];
  if (!handler) return;
  try {
    const result = handler(msg);
    if (msg.requestId !== undefined) postMessage({ type: 'reply', requestId: msg.requestId, result });
  } catch (err) {
    if (msg.requestId !== undefined) postMessage({ type: 'reply', requestId: msg.requestId, error: String(err) });
    else postMessage({ type: 'error', message: String(err) });
  }
};
