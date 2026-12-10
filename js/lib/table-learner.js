// Learning the counting table instead of counting it.
// Start with a table of zeros (every next character equally likely) and
// improve it with the same 4-step loop that trains every neural network.
export class TableLearner {
  constructor(bigram) {
    this.V = bigram.V;
    this.counts = bigram.counts;
    this.rowTotals = bigram.rowTotals;
    this.N = this.rowTotals.reduce((a, b) => a + b, 0);
    this.weights = new Float64Array(this.V * this.V); // raw scores ("logits")
    this.probs = new Float64Array(this.V * this.V);
    this.grad = new Float64Array(this.V * this.V);
    this.steps = 0;
    this.guess();
  }

  // 1. Guess: turn each row of scores into probabilities (softmax).
  guess() {
    const { V, weights, probs } = this;
    for (let a = 0; a < V; a++) {
      let max = -Infinity;
      for (let b = 0; b < V; b++) max = Math.max(max, weights[a * V + b]);
      let sum = 0;
      for (let b = 0; b < V; b++) {
        probs[a * V + b] = Math.exp(weights[a * V + b] - max);
        sum += probs[a * V + b];
      }
      for (let b = 0; b < V; b++) probs[a * V + b] /= sum;
    }
  }

  // 2. Measure the surprise: average -log(probability of what really came next),
  //    over every pair of characters in the text.
  loss() {
    const { V, counts, probs } = this;
    let total = 0;
    for (let i = 0; i < V * V; i++) if (counts[i]) total -= counts[i] * Math.log(probs[i]);
    return total / this.N;
  }

  // 3. Find the blame: for softmax + surprise, the gradient is simply
  //    (how often the model predicted it) - (how often it really happened).
  blame() {
    const { V, counts, rowTotals, probs, grad, N } = this;
    for (let a = 0; a < V; a++) {
      for (let b = 0; b < V; b++) {
        grad[a * V + b] = (rowTotals[a] * probs[a * V + b] - counts[a * V + b]) / N;
      }
    }
  }

  // 4. Nudge every score a little in the direction that lowers the surprise.
  nudge(learningRate) {
    for (let i = 0; i < this.weights.length; i++) this.weights[i] -= learningRate * this.grad[i];
  }

  trainStep(learningRate) {
    this.guess();
    const loss = this.loss();
    this.blame();
    this.nudge(learningRate);
    this.guess();
    this.steps++;
    return loss;
  }

  // The best possible loss: what you get by simply counting.
  countingLoss() {
    const { V, counts, rowTotals } = this;
    let total = 0;
    for (let a = 0; a < V; a++) {
      for (let b = 0; b < V; b++) {
        const c = counts[a * V + b];
        if (c) total -= c * Math.log(c / rowTotals[a]);
      }
    }
    return total / this.N;
  }
}
