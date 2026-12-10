// Squash many-dimensional vectors down to 2D so we can plot them.
// PCA finds the two directions in which the points are most spread out.
// rows: array of n vectors (each an array or Float32Array of length d).
export function pca2d(rows) {
  const n = rows.length;
  if (n === 0) return [];
  const d = rows[0].length;
  const mean = new Float64Array(d);
  for (const r of rows) for (let j = 0; j < d; j++) mean[j] += r[j] / n;
  const X = rows.map((r) => Float64Array.from(r, (v, j) => v - mean[j]));

  // covariance-times-vector without building the d x d matrix
  const covTimes = (v) => {
    const out = new Float64Array(d);
    for (const x of X) {
      let dot = 0;
      for (let j = 0; j < d; j++) dot += x[j] * v[j];
      for (let j = 0; j < d; j++) out[j] += x[j] * dot;
    }
    return out;
  };

  const components = [];
  for (let k = 0; k < 2; k++) {
    let v = Float64Array.from({ length: d }, (_, j) => Math.sin(j * 12.9898 + k * 78.233));
    for (let iter = 0; iter < 60; iter++) {
      let w = covTimes(v);
      for (const c of components) {
        let dot = 0;
        for (let j = 0; j < d; j++) dot += w[j] * c[j];
        for (let j = 0; j < d; j++) w[j] -= dot * c[j];
      }
      let norm = 0;
      for (let j = 0; j < d; j++) norm += w[j] * w[j];
      norm = Math.sqrt(norm) || 1;
      for (let j = 0; j < d; j++) w[j] /= norm;
      v = w;
    }
    components.push(v);
  }
  return X.map((x) => components.map((c) => {
    let dot = 0;
    for (let j = 0; j < d; j++) dot += x[j] * c[j];
    return dot;
  }));
}

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
}
