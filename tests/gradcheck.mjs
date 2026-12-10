// Checks that every backward() gradient matches a numerical estimate:
// nudge one weight up and down a tiny bit and see how much the loss moves.
// Run: node tests/gradcheck.mjs
import { GPT, paramShapes, makeRng } from '../js/gpt/model.js';

const config = { vocabSize: 7, blockSize: 5, nLayer: 2, nHead: 2, nEmbd: 8 };
const model = new GPT(config, { ArrayType: Float64Array, seed: 42 });
// Bigger random weights than the default init, so every path carries signal.
const rng = makeRng(7);
for (let i = 0; i < model.params.length; i++) model.params[i] += rng.normal() * 0.3;

const B = 2;
const T = 5;
const inputs = Int32Array.from({ length: B * T }, () => Math.floor(rng.next() * config.vocabSize));
const targets = Int32Array.from({ length: B * T }, () => Math.floor(rng.next() * config.vocabSize));

model.forward(inputs, targets, B, T);
model.zeroGrad();
model.backward();
const analytic = Float64Array.from(model.grads);

const h = 1e-5;
let worst = 0;
let offset = 0;
let failed = false;
for (const [name, size] of paramShapes(config)) {
  let worstHere = 0;
  for (let i = offset; i < offset + size; i++) {
    const old = model.params[i];
    model.params[i] = old + h;
    const up = model.forward(inputs, targets, B, T);
    model.params[i] = old - h;
    const down = model.forward(inputs, targets, B, T);
    model.params[i] = old;
    const numeric = (up - down) / (2 * h);
    const err = Math.abs(numeric - analytic[i]) / Math.max(1e-8, Math.abs(numeric) + Math.abs(analytic[i]));
    if (Math.abs(numeric) > 1e-7 || Math.abs(analytic[i]) > 1e-7) worstHere = Math.max(worstHere, err);
  }
  const ok = worstHere < 1e-5;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(9)} worst relative error ${worstHere.toExponential(2)}`);
  worst = Math.max(worst, worstHere);
  offset += size;
}
console.log(failed ? '\nGradient check FAILED' : `\nAll gradients match (worst ${worst.toExponential(2)})`);
process.exit(failed ? 1 : 0);
