// Retrieval: split your file into chunks, turn each chunk into an embedding
// (a list of 384 numbers that captures its meaning), and find the chunks whose
// embeddings are closest to a question's embedding.
import { emit } from '../state.js';
import { loadLib } from './llm.js';
import { csvToRecords } from '../lib/data.js';
import { load, save } from '../lib/store.js';

const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const MAX_CHUNKS = 300;

export const rag = {
  status: 'none', // none | loading | ready | error
  progress: 0,
  error: null,
  extractor: null,
  // the current index
  chunks: [], // { text }
  vectors: [], // Float32Array(384) each
  dataName: null,
  chunkSize: 0,
};
Object.assign(rag, load('rag')); // the index you built before a reload, if any

// Keep the index, so a reload doesn't throw away the embedding work.
export function saveIndex() {
  const { chunks, vectors, dataName, chunkSize } = rag;
  save('rag', { chunks, vectors, dataName, chunkSize });
}

// Load the embedding model once. Calling again while it loads waits for the same load.
let loading = null;
export function loadEmbedder() {
  if (rag.status === 'ready') return Promise.resolve();
  loading ||= startLoading().finally(() => {
    loading = null;
  });
  return loading;
}

async function startLoading() {
  rag.status = 'loading';
  emit('rag', rag);
  try {
    const { pipeline } = await loadLib();
    rag.extractor = await pipeline('feature-extraction', EMBED_MODEL, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (e) => {
        if (e.status === 'progress' && e.total && e.file?.endsWith('.onnx')) {
          rag.progress = e.loaded / e.total;
          emit('rag', rag);
        }
      },
    });
    rag.status = 'ready';
  } catch (err) {
    rag.status = 'error';
    rag.error = err.message || String(err);
  }
  emit('rag', rag);
}

// Texts -> embeddings. Each comes back with length 1, so the similarity of two
// embeddings is just their dot product (cosine similarity).
export async function embed(texts, onProgress = () => {}) {
  const out = [];
  const batch = 8;
  for (let i = 0; i < texts.length; i += batch) {
    const tensor = await rag.extractor(texts.slice(i, i + batch), { pooling: 'mean', normalize: true });
    const [n, d] = tensor.dims;
    for (let k = 0; k < n; k++) out.push(tensor.data.slice(k * d, (k + 1) * d));
    onProgress(Math.min(1, (i + batch) / texts.length));
  }
  return out;
}

// Split text into chunks of about `size` characters, cutting between sentences.
// CSV files are split between rows, and each row is written as "column: value".
export function chunkText(text, kind, size, overlap = true) {
  const pieces = kind === 'csv'
    ? csvToRecords(text)
    : text.split(/\n\s*\n|(?<=[.!?])\s+|\n(?=#)/).map((s) => s.trim()).filter(Boolean);
  const chunks = [];
  let current = [];
  let length = 0;
  const flush = () => {
    if (!current.length) return;
    chunks.push({ text: current.join(kind === 'csv' ? '\n' : ' ') });
    current = overlap && kind !== 'csv' && current.length > 1 ? [current[current.length - 1]] : [];
    length = current.reduce((a, s) => a + s.length + 1, 0);
  };
  for (let piece of pieces) {
    while (piece.length > size) {
      // a single very long piece: cut it
      flush();
      chunks.push({ text: piece.slice(0, size) });
      piece = piece.slice(size);
    }
    if (length + piece.length > size && current.length) flush();
    current.push(piece);
    length += piece.length + 1;
    if (chunks.length >= MAX_CHUNKS) break;
  }
  flush();
  return chunks.slice(0, MAX_CHUNKS);
}

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function search(queryVector, k) {
  return rag.vectors
    .map((v, index) => ({ index, score: dot(queryVector, v) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
