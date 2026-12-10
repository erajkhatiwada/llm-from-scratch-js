// The counting model ("bigram"): for every character, count which character
// came next in your file. The table of counts IS the model.
import { sampleIndex, applyTemperature } from './sampling.js';

export class Bigram {
  constructor(ids, vocabSize) {
    this.V = vocabSize;
    this.counts = new Float64Array(vocabSize * vocabSize);
    this.rowTotals = new Float64Array(vocabSize);
    for (let i = 0; i + 1 < ids.length; i++) {
      this.counts[ids[i] * vocabSize + ids[i + 1]]++;
      this.rowTotals[ids[i]]++;
    }
  }

  // Probability of each next character after `a`. Adding 1 to every count
  // ("smoothing") means nothing is ever impossible, just unlikely.
  probs(a, smoothing = 1) {
    const V = this.V;
    const row = new Float32Array(V);
    const total = this.rowTotals[a] + smoothing * V;
    for (let b = 0; b < V; b++) row[b] = (this.counts[a * V + b] + smoothing) / total;
    return row;
  }

  // Average surprise (-log probability of what really came next).
  loss(ids, smoothing = 1, maxPairs = 200_000) {
    const V = this.V;
    const n = Math.min(ids.length - 1, maxPairs);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const a = ids[i];
      const p = (this.counts[a * V + ids[i + 1]] + smoothing) / (this.rowTotals[a] + smoothing * V);
      sum -= Math.log(p);
    }
    return sum / Math.max(1, n);
  }

  generate(startId, length, temperature = 1, random = Math.random) {
    const out = [startId];
    for (let i = 0; i < length; i++) {
      const probs = applyTemperature(this.probs(out[out.length - 1]), temperature);
      out.push(sampleIndex(probs, random));
    }
    return out;
  }
}
