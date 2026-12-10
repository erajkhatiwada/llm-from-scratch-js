// Turning probabilities into a choice. The model only gives probabilities;
// this code is what actually picks the next token.

// Temperature reshapes the probabilities: below 1 sharpens them (safer, more
// repetitive), above 1 flattens them (wilder). p_i -> p_i^(1/T), renormalized.
export function applyTemperature(probs, temperature) {
  const out = new Float32Array(probs.length);
  if (temperature <= 0.01) {
    let best = 0;
    for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
    out[best] = 1;
    return out;
  }
  let sum = 0;
  for (let i = 0; i < probs.length; i++) {
    out[i] = Math.pow(probs[i], 1 / temperature);
    sum += out[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

// Roll a weighted die: walk along the probabilities until the random number runs out.
export function sampleIndex(probs, random = Math.random) {
  let r = random();
  for (let i = 0; i < probs.length; i++) {
    r -= probs[i];
    if (r <= 0) return i;
  }
  return probs.length - 1;
}

export function topK(probs, k) {
  const idx = Array.from(probs.keys ? probs.keys() : probs.map((_, i) => i));
  idx.sort((a, b) => probs[b] - probs[a]);
  return idx.slice(0, k).map((i) => [i, probs[i]]);
}

export function softmax(logits, temperature = 1) {
  let max = -Infinity;
  for (const v of logits) if (v > max) max = v;
  const out = new Float32Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    out[i] = Math.exp((logits[i] - max) / temperature);
    sum += out[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
