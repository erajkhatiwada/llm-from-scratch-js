// A tiny GPT written from scratch in plain JavaScript. No libraries.
//
// It has the same shape as GPT-2, just much smaller. Every layer is a pair of
// functions:
//   forward  - turn inputs into outputs
//   backward - given how the outputs should change, work out how the inputs
//              and the weights should change (the "gradients")
// Training = forward, measure the loss, backward, nudge every weight a little.
//
// The layout follows Andrej Karpathy's llm.c (github.com/karpathy/llm.c).
// All numbers live in flat Float32Arrays: a (rows x cols) matrix is stored row
// after row, so element [r][c] is at index r * cols + c.

// ---------------------------------------------------------------------------
// Random numbers (seeded, so runs are repeatable)
// ---------------------------------------------------------------------------

export function makeRng(seed = 1337) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = 1 - next();
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, normal };
}

// ---------------------------------------------------------------------------
// Layers: forward and backward
// Shapes: B = batch size, T = sequence length, C = channels (embedding size),
// NH = number of attention heads, V = vocabulary size, N = B * T.
// Backward functions ADD into their outputs (+=), so zero them first.
// ---------------------------------------------------------------------------

// Embedding: each token id picks a row of wte (what the token is) and each
// position picks a row of wpe (where it is). The two are added.
export function encoderForward(out, inp, wte, wpe, B, T, C) {
  for (let b = 0; b < B; b++) {
    for (let t = 0; t < T; t++) {
      const o = (b * T + t) * C;
      const ix = inp[b * T + t] * C;
      const p = t * C;
      for (let i = 0; i < C; i++) out[o + i] = wte[ix + i] + wpe[p + i];
    }
  }
}

export function encoderBackward(dwte, dwpe, dout, inp, B, T, C) {
  for (let b = 0; b < B; b++) {
    for (let t = 0; t < T; t++) {
      const o = (b * T + t) * C;
      const ix = inp[b * T + t] * C;
      const p = t * C;
      for (let i = 0; i < C; i++) {
        dwte[ix + i] += dout[o + i];
        dwpe[p + i] += dout[o + i];
      }
    }
  }
}

// LayerNorm: rescale each row to mean 0 and spread 1, then apply a learned
// scale (weight) and shift (bias). Keeps numbers in a healthy range.
export function layernormForward(out, mean, rstd, inp, weight, bias, N, C) {
  const eps = 1e-5;
  for (let n = 0; n < N; n++) {
    const x = n * C;
    let m = 0;
    for (let i = 0; i < C; i++) m += inp[x + i];
    m /= C;
    let v = 0;
    for (let i = 0; i < C; i++) {
      const d = inp[x + i] - m;
      v += d * d;
    }
    v /= C;
    const s = 1 / Math.sqrt(v + eps);
    for (let i = 0; i < C; i++) {
      out[x + i] = s * (inp[x + i] - m) * weight[i] + bias[i];
    }
    mean[n] = m;
    rstd[n] = s;
  }
}

export function layernormBackward(dinp, dweight, dbias, dout, inp, weight, mean, rstd, N, C) {
  for (let n = 0; n < N; n++) {
    const x = n * C;
    const m = mean[n];
    const s = rstd[n];
    let dnormMean = 0;
    let dnormNormMean = 0;
    for (let i = 0; i < C; i++) {
      const norm = (inp[x + i] - m) * s;
      const dnorm = weight[i] * dout[x + i];
      dnormMean += dnorm;
      dnormNormMean += dnorm * norm;
    }
    dnormMean /= C;
    dnormNormMean /= C;
    for (let i = 0; i < C; i++) {
      const norm = (inp[x + i] - m) * s;
      const dnorm = weight[i] * dout[x + i];
      dbias[i] += dout[x + i];
      dweight[i] += norm * dout[x + i];
      dinp[x + i] += (dnorm - dnormMean - norm * dnormNormMean) * s;
    }
  }
}

// Matmul (a "linear layer"): every output is a weighted sum of the inputs.
//   out[n][j] = bias[j] + sum over i of inp[n][i] * weight[j][i]
// weight has shape (OC, C): one row of C weights per output.
// This is where almost all the time goes, so the loops work on 4 outputs at
// once (same math, about twice as fast in JavaScript).
export function matmulForward(out, inp, weight, bias, N, C, OC) {
  for (let n = 0; n < N; n++) {
    const x = n * C;
    const o = n * OC;
    let j = 0;
    for (; j + 3 < OC; j += 4) {
      const w0 = j * C, w1 = w0 + C, w2 = w1 + C, w3 = w2 + C;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      for (let i = 0; i < C; i++) {
        const v = inp[x + i];
        s0 += v * weight[w0 + i];
        s1 += v * weight[w1 + i];
        s2 += v * weight[w2 + i];
        s3 += v * weight[w3 + i];
      }
      if (bias) {
        s0 += bias[j]; s1 += bias[j + 1]; s2 += bias[j + 2]; s3 += bias[j + 3];
      }
      out[o + j] = s0; out[o + j + 1] = s1; out[o + j + 2] = s2; out[o + j + 3] = s3;
    }
    for (; j < OC; j++) {
      const w = j * C;
      let s = bias ? bias[j] : 0;
      for (let i = 0; i < C; i++) s += inp[x + i] * weight[w + i];
      out[o + j] = s;
    }
  }
}

export function matmulBackward(dinp, dweight, dbias, dout, inp, weight, N, C, OC) {
  // gradient for the inputs: dinp[n][i] += sum over j of dout[n][j] * weight[j][i]
  for (let n = 0; n < N; n++) {
    const x = n * C;
    const o = n * OC;
    let j = 0;
    for (; j + 3 < OC; j += 4) {
      const d0 = dout[o + j], d1 = dout[o + j + 1], d2 = dout[o + j + 2], d3 = dout[o + j + 3];
      const w0 = j * C, w1 = w0 + C, w2 = w1 + C, w3 = w2 + C;
      for (let i = 0; i < C; i++) {
        dinp[x + i] += d0 * weight[w0 + i] + d1 * weight[w1 + i] + d2 * weight[w2 + i] + d3 * weight[w3 + i];
      }
    }
    for (; j < OC; j++) {
      const d = dout[o + j];
      const w = j * C;
      for (let i = 0; i < C; i++) dinp[x + i] += d * weight[w + i];
    }
  }
  // gradient for the weights: dweight[j][i] += sum over n of dout[n][j] * inp[n][i]
  for (let j = 0; j < OC; j++) {
    const w = j * C;
    let n = 0;
    for (; n + 3 < N; n += 4) {
      const d0 = dout[n * OC + j], d1 = dout[(n + 1) * OC + j];
      const d2 = dout[(n + 2) * OC + j], d3 = dout[(n + 3) * OC + j];
      if (dbias) dbias[j] += d0 + d1 + d2 + d3;
      const x0 = n * C, x1 = x0 + C, x2 = x1 + C, x3 = x2 + C;
      for (let i = 0; i < C; i++) {
        dweight[w + i] += d0 * inp[x0 + i] + d1 * inp[x1 + i] + d2 * inp[x2 + i] + d3 * inp[x3 + i];
      }
    }
    for (; n < N; n++) {
      const d = dout[n * OC + j];
      if (dbias) dbias[j] += d;
      const x = n * C;
      for (let i = 0; i < C; i++) dweight[w + i] += d * inp[x + i];
    }
  }
}

// Attention: the part that lets a position look back at earlier positions.
// inp holds query, key and value vectors side by side: (B, T, 3C).
// For each position t and head h:
//   score(t2) = query(t) . key(t2) / sqrt(headSize)   for every t2 <= t
//   att = softmax(scores)          -> how much t "pays attention" to each t2
//   out(t) = sum over t2 of att(t2) * value(t2)
// preatt and att are (B, NH, T, T). Positions after t are masked out (zero),
// so the model can never peek at the future it is trying to predict.
export function attentionForward(out, preatt, att, inp, B, T, C, NH) {
  const C3 = C * 3;
  const hs = C / NH;
  const scale = 1 / Math.sqrt(hs);
  for (let b = 0; b < B; b++) {
    for (let t = 0; t < T; t++) {
      for (let h = 0; h < NH; h++) {
        const q = b * T * C3 + t * C3 + h * hs;
        const row = b * NH * T * T + h * T * T + t * T;
        let maxv = -Infinity;
        for (let t2 = 0; t2 <= t; t2++) {
          const k = b * T * C3 + t2 * C3 + h * hs + C;
          let v = 0;
          for (let i = 0; i < hs; i++) v += inp[q + i] * inp[k + i];
          v *= scale;
          if (v > maxv) maxv = v;
          preatt[row + t2] = v;
        }
        let sum = 0;
        for (let t2 = 0; t2 <= t; t2++) {
          const e = Math.exp(preatt[row + t2] - maxv);
          sum += e;
          att[row + t2] = e;
        }
        const inv = sum === 0 ? 0 : 1 / sum;
        for (let t2 = 0; t2 < T; t2++) {
          if (t2 <= t) att[row + t2] *= inv;
          else {
            att[row + t2] = 0;
            preatt[row + t2] = 0;
          }
        }
        const o = b * T * C + t * C + h * hs;
        for (let i = 0; i < hs; i++) out[o + i] = 0;
        for (let t2 = 0; t2 <= t; t2++) {
          const val = b * T * C3 + t2 * C3 + h * hs + C * 2;
          const a = att[row + t2];
          for (let i = 0; i < hs; i++) out[o + i] += a * inp[val + i];
        }
      }
    }
  }
}

export function attentionBackward(dinp, dpreatt, datt, dout, inp, att, B, T, C, NH) {
  const C3 = C * 3;
  const hs = C / NH;
  const scale = 1 / Math.sqrt(hs);
  for (let b = 0; b < B; b++) {
    for (let t = 0; t < T; t++) {
      for (let h = 0; h < NH; h++) {
        const row = b * NH * T * T + h * T * T + t * T;
        const q = b * T * C3 + t * C3 + h * hs;
        const o = b * T * C + t * C + h * hs;
        // through the weighted sum of values
        for (let t2 = 0; t2 <= t; t2++) {
          const val = b * T * C3 + t2 * C3 + h * hs + C * 2;
          const a = att[row + t2];
          let d = 0;
          for (let i = 0; i < hs; i++) {
            d += inp[val + i] * dout[o + i];
            dinp[val + i] += a * dout[o + i];
          }
          datt[row + t2] += d;
        }
        // through the softmax: dpre = att * (datt - sum(att * datt))
        let dot = 0;
        for (let t2 = 0; t2 <= t; t2++) dot += att[row + t2] * datt[row + t2];
        for (let t2 = 0; t2 <= t; t2++) {
          dpreatt[row + t2] += att[row + t2] * (datt[row + t2] - dot);
        }
        // through the query . key scores
        for (let t2 = 0; t2 <= t; t2++) {
          const k = b * T * C3 + t2 * C3 + h * hs + C;
          const d = dpreatt[row + t2] * scale;
          for (let i = 0; i < hs; i++) {
            dinp[q + i] += inp[k + i] * d;
            dinp[k + i] += inp[q + i] * d;
          }
        }
      }
    }
  }
}

// GELU: a smooth version of "if negative, make it (almost) zero".
// This bend is what lets stacked layers learn more than straight lines.
const GELU_S = Math.sqrt(2 / Math.PI);

export function geluForward(out, inp, n) {
  for (let i = 0; i < n; i++) {
    const x = inp[i];
    out[i] = 0.5 * x * (1 + Math.tanh(GELU_S * (x + 0.044715 * x * x * x)));
  }
}

export function geluBackward(dinp, inp, dout, n) {
  for (let i = 0; i < n; i++) {
    const x = inp[i];
    const th = Math.tanh(GELU_S * (x + 0.044715 * x * x * x));
    const sech2 = 1 - th * th;
    const local = 0.5 * (1 + th) + x * 0.5 * sech2 * GELU_S * (1 + 3 * 0.044715 * x * x);
    dinp[i] += local * dout[i];
  }
}

// Residual connection: add the layer's input back onto its output, so every
// layer only has to learn a small correction.
export function residualForward(out, a, b, n) {
  for (let i = 0; i < n; i++) out[i] = a[i] + b[i];
}

export function residualBackward(da, db, dout, n) {
  for (let i = 0; i < n; i++) {
    da[i] += dout[i];
    db[i] += dout[i];
  }
}

// Softmax: turn raw scores ("logits") into probabilities that add up to 1.
export function softmaxForward(probs, logits, N, V, temperature = 1) {
  for (let n = 0; n < N; n++) {
    const x = n * V;
    let maxv = -Infinity;
    for (let i = 0; i < V; i++) if (logits[x + i] > maxv) maxv = logits[x + i];
    let sum = 0;
    for (let i = 0; i < V; i++) {
      const e = Math.exp((logits[x + i] - maxv) / temperature);
      probs[x + i] = e;
      sum += e;
    }
    for (let i = 0; i < V; i++) probs[x + i] /= sum;
  }
}

// Cross-entropy loss: how surprised was the model by the real next token?
// loss = -log(probability it gave to the right answer). 0 = certain and right.
export function crossentropyForward(losses, probs, targets, N, V) {
  for (let n = 0; n < N; n++) losses[n] = -Math.log(probs[n * V + targets[n]]);
}

// The gradient of softmax + cross-entropy together is beautifully simple:
// (probability it gave) - (1 for the right answer, 0 for the rest).
export function crossentropySoftmaxBackward(dlogits, dlosses, probs, targets, N, V) {
  for (let n = 0; n < N; n++) {
    const x = n * V;
    const dl = dlosses[n];
    const target = targets[n];
    for (let i = 0; i < V; i++) {
      dlogits[x + i] += (probs[x + i] - (i === target ? 1 : 0)) * dl;
    }
  }
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export function paramShapes({ vocabSize: V, blockSize: T, nLayer: L, nEmbd: C }) {
  return [
    ['wte', V * C], // token embeddings, also reused as the output layer
    ['wpe', T * C], // position embeddings
    ['ln1w', L * C], ['ln1b', L * C],
    ['qkvw', L * 3 * C * C], ['qkvb', L * 3 * C],
    ['attprojw', L * C * C], ['attprojb', L * C],
    ['ln2w', L * C], ['ln2b', L * C],
    ['fcw', L * 4 * C * C], ['fcb', L * 4 * C],
    ['fcprojw', L * C * 4 * C], ['fcprojb', L * C],
    ['lnfw', C], ['lnfb', C],
  ];
}

export function countParams(config) {
  return paramShapes(config).reduce((sum, [, size]) => sum + size, 0);
}

function makeViews(buffer, shapes) {
  const views = {};
  let offset = 0;
  for (const [name, size] of shapes) {
    views[name] = buffer.subarray(offset, offset + size);
    offset += size;
  }
  return views;
}

export class GPT {
  constructor(config, { ArrayType = Float32Array, seed = 1337 } = {}) {
    if (config.nEmbd % config.nHead !== 0) throw new Error('nEmbd must be divisible by nHead');
    this.config = { ...config };
    this.A = ArrayType;
    const shapes = paramShapes(config);
    this.numParams = countParams(config);
    this.params = new ArrayType(this.numParams);
    this.grads = new ArrayType(this.numParams);
    this.m = new ArrayType(this.numParams);
    this.v = new ArrayType(this.numParams);
    this.p = makeViews(this.params, shapes);
    this.g = makeViews(this.grads, shapes);
    this.step = 0;
    this.acts = null;
    this.dacts = null;
    this.actsSize = 0;

    // Start from small random numbers. Layer norms start as "do nothing".
    const rng = makeRng(seed);
    const residualScale = 0.02 / Math.sqrt(2 * config.nLayer);
    for (const [name, view] of Object.entries(this.p)) {
      if (name.startsWith('ln')) {
        view.fill(name.endsWith('w') ? 1 : 0);
      } else if (name.endsWith('b')) {
        view.fill(0);
      } else {
        const std = name === 'attprojw' || name === 'fcprojw' ? residualScale : 0.02;
        for (let i = 0; i < view.length; i++) view[i] = rng.normal() * std;
      }
    }
  }

  // Scratch space for every intermediate result of one forward pass.
  ensureActs(B, T) {
    const { vocabSize: V, nLayer: L, nHead: NH, nEmbd: C } = this.config;
    const N = B * T;
    if (this.acts && this.actsSize >= N && this.actsT >= T && this.actsB >= B) return;
    const A = this.A;
    const make = () => ({
      encoded: new A(N * C),
      ln1: new A(L * N * C), ln1Mean: new A(L * N), ln1Rstd: new A(L * N),
      qkv: new A(L * N * 3 * C),
      atty: new A(L * N * C),
      preatt: new A(L * B * NH * T * T), att: new A(L * B * NH * T * T),
      attproj: new A(L * N * C),
      residual2: new A(L * N * C),
      ln2: new A(L * N * C), ln2Mean: new A(L * N), ln2Rstd: new A(L * N),
      fch: new A(L * N * 4 * C), fchGelu: new A(L * N * 4 * C),
      fcproj: new A(L * N * C),
      residual3: new A(L * N * C),
      lnf: new A(N * C), lnfMean: new A(N), lnfRstd: new A(N),
      logits: new A(N * V), probs: new A(N * V), losses: new A(N),
    });
    this.acts = make();
    this.dacts = make();
    this.actsSize = N;
    this.actsB = B;
    this.actsT = T;
  }

  // Run the model. inputs/targets are Int32Arrays of length B * T.
  // Returns the mean loss if targets are given.
  forward(inputs, targets, B, T) {
    const { vocabSize: V, nLayer: L, nHead: NH, nEmbd: C } = this.config;
    this.ensureActs(B, T);
    const p = this.p;
    const a = this.acts;
    const N = B * T;
    this.lastB = B;
    this.lastT = T;
    this.lastInputs = inputs;
    this.lastTargets = targets;

    encoderForward(a.encoded, inputs, p.wte, p.wpe, B, T, C);
    let residual = a.encoded;
    for (let l = 0; l < L; l++) {
      const s = layerSlices(a, l, N, B, T, C, NH);
      const w = layerWeights(p, l, C);
      layernormForward(s.ln1, s.ln1Mean, s.ln1Rstd, residual, w.ln1w, w.ln1b, N, C);
      matmulForward(s.qkv, s.ln1, w.qkvw, w.qkvb, N, C, 3 * C);
      attentionForward(s.atty, s.preatt, s.att, s.qkv, B, T, C, NH);
      matmulForward(s.attproj, s.atty, w.attprojw, w.attprojb, N, C, C);
      residualForward(s.residual2, residual, s.attproj, N * C);
      layernormForward(s.ln2, s.ln2Mean, s.ln2Rstd, s.residual2, w.ln2w, w.ln2b, N, C);
      matmulForward(s.fch, s.ln2, w.fcw, w.fcb, N, C, 4 * C);
      geluForward(s.fchGelu, s.fch, N * 4 * C);
      matmulForward(s.fcproj, s.fchGelu, w.fcprojw, w.fcprojb, N, 4 * C, C);
      residualForward(s.residual3, s.residual2, s.fcproj, N * C);
      residual = s.residual3;
    }
    layernormForward(a.lnf, a.lnfMean, a.lnfRstd, residual, p.lnfw, p.lnfb, N, C);
    matmulForward(a.logits, a.lnf, p.wte, null, N, C, V);
    softmaxForward(a.probs, a.logits, N, V);

    if (!targets) return null;
    crossentropyForward(a.losses, a.probs, targets, N, V);
    let loss = 0;
    for (let n = 0; n < N; n++) loss += a.losses[n];
    return loss / N;
  }

  zeroGrad() {
    this.grads.fill(0);
  }

  // Walk the forward pass in reverse, filling this.grads.
  backward() {
    const { vocabSize: V, nLayer: L, nHead: NH, nEmbd: C } = this.config;
    const B = this.lastB;
    const T = this.lastT;
    const N = B * T;
    const p = this.p;
    const g = this.g;
    const a = this.acts;
    const d = this.dacts;
    for (const arr of Object.values(d)) arr.fill(0);

    d.losses.fill(1 / N);
    crossentropySoftmaxBackward(d.logits, d.losses, a.probs, this.lastTargets, N, V);
    matmulBackward(d.lnf, g.wte, null, d.logits, a.lnf, p.wte, N, C, V);
    const last = layerSlices(a, L - 1, N, B, T, C, NH);
    const dlast = layerSlices(d, L - 1, N, B, T, C, NH);
    layernormBackward(dlast.residual3, g.lnfw, g.lnfb, d.lnf, last.residual3, p.lnfw, a.lnfMean, a.lnfRstd, N, C);

    for (let l = L - 1; l >= 0; l--) {
      const s = layerSlices(a, l, N, B, T, C, NH);
      const ds = layerSlices(d, l, N, B, T, C, NH);
      const w = layerWeights(p, l, C);
      const dw = layerWeights(g, l, C);
      const residual = l === 0 ? a.encoded : layerSlices(a, l - 1, N, B, T, C, NH).residual3;
      const dresidual = l === 0 ? d.encoded : layerSlices(d, l - 1, N, B, T, C, NH).residual3;

      residualBackward(ds.residual2, ds.fcproj, ds.residual3, N * C);
      matmulBackward(ds.fchGelu, dw.fcprojw, dw.fcprojb, ds.fcproj, s.fchGelu, w.fcprojw, N, 4 * C, C);
      geluBackward(ds.fch, s.fch, ds.fchGelu, N * 4 * C);
      matmulBackward(ds.ln2, dw.fcw, dw.fcb, ds.fch, s.ln2, w.fcw, N, C, 4 * C);
      layernormBackward(ds.residual2, dw.ln2w, dw.ln2b, ds.ln2, s.residual2, w.ln2w, s.ln2Mean, s.ln2Rstd, N, C);
      residualBackward(dresidual, ds.attproj, ds.residual2, N * C);
      matmulBackward(ds.atty, dw.attprojw, dw.attprojb, ds.attproj, s.atty, w.attprojw, N, C, C);
      attentionBackward(ds.qkv, ds.preatt, ds.att, ds.atty, s.qkv, s.att, B, T, C, NH);
      matmulBackward(ds.ln1, dw.qkvw, dw.qkvb, ds.qkv, s.ln1, w.qkvw, N, C, 3 * C);
      layernormBackward(dresidual, dw.ln1w, dw.ln1b, ds.ln1, residual, w.ln1w, s.ln1Mean, s.ln1Rstd, N, C);
    }
    encoderBackward(g.wte, g.wpe, d.encoded, this.lastInputs, B, T, C);
  }

  // Shrink the gradient if it is huge, so one bad batch can't wreck the model.
  clipGradients(maxNorm = 1) {
    let sum = 0;
    for (let i = 0; i < this.grads.length; i++) sum += this.grads[i] * this.grads[i];
    const norm = Math.sqrt(sum);
    if (norm > maxNorm) {
      const k = maxNorm / norm;
      for (let i = 0; i < this.grads.length; i++) this.grads[i] *= k;
    }
    return norm;
  }

  // Adam: move each weight a small step against its gradient, using running
  // averages so the steps are smooth and sensibly sized.
  update(lr, beta1 = 0.9, beta2 = 0.99, eps = 1e-8, weightDecay = 0) {
    this.step++;
    const c1 = 1 - Math.pow(beta1, this.step);
    const c2 = 1 - Math.pow(beta2, this.step);
    const { params, grads, m, v } = this;
    for (let i = 0; i < params.length; i++) {
      const gr = grads[i];
      m[i] = beta1 * m[i] + (1 - beta1) * gr;
      v[i] = beta2 * v[i] + (1 - beta2) * gr * gr;
      const mh = m[i] / c1;
      const vh = v[i] / c2;
      params[i] -= lr * (mh / (Math.sqrt(vh) + eps) + weightDecay * params[i]);
    }
  }

  // Attention weights from the last forward pass, for batch row 0:
  // a T x T matrix where row t says how much position t looked at each earlier one.
  attentionMatrix(layer, head) {
    const { nHead: NH } = this.config;
    const B = this.lastB;
    const T = this.lastT;
    const start = layer * B * NH * T * T + head * T * T;
    return this.acts.att.slice(start, start + T * T);
  }

  // Next-token probabilities at position t of the last forward pass (batch row 0).
  probsAt(t) {
    const V = this.config.vocabSize;
    return this.acts.probs.slice(t * V, (t + 1) * V);
  }

  logitsAt(t) {
    const V = this.config.vocabSize;
    return this.acts.logits.slice(t * V, (t + 1) * V);
  }
}

function layerSlices(a, l, N, B, T, C, NH) {
  const span = (arr, size) => arr.subarray(l * size, (l + 1) * size);
  return {
    ln1: span(a.ln1, N * C), ln1Mean: span(a.ln1Mean, N), ln1Rstd: span(a.ln1Rstd, N),
    qkv: span(a.qkv, N * 3 * C),
    atty: span(a.atty, N * C),
    preatt: span(a.preatt, B * NH * T * T), att: span(a.att, B * NH * T * T),
    attproj: span(a.attproj, N * C),
    residual2: span(a.residual2, N * C),
    ln2: span(a.ln2, N * C), ln2Mean: span(a.ln2Mean, N), ln2Rstd: span(a.ln2Rstd, N),
    fch: span(a.fch, N * 4 * C), fchGelu: span(a.fchGelu, N * 4 * C),
    fcproj: span(a.fcproj, N * C),
    residual3: span(a.residual3, N * C),
  };
}

function layerWeights(p, l, C) {
  const span = (arr, size) => arr.subarray(l * size, (l + 1) * size);
  return {
    ln1w: span(p.ln1w, C), ln1b: span(p.ln1b, C),
    qkvw: span(p.qkvw, 3 * C * C), qkvb: span(p.qkvb, 3 * C),
    attprojw: span(p.attprojw, C * C), attprojb: span(p.attprojb, C),
    ln2w: span(p.ln2w, C), ln2b: span(p.ln2b, C),
    fcw: span(p.fcw, 4 * C * C), fcb: span(p.fcb, 4 * C),
    fcprojw: span(p.fcprojw, C * 4 * C), fcprojb: span(p.fcprojb, C),
  };
}
