// A real, pre-trained LLM running in your browser, via Transformers.js.
// The library (and the model) are only downloaded when you ask for them.
// Transformers.js caches model files in the browser, so the next visit is fast.
import { emit } from '../state.js';
import { load, save } from '../lib/store.js';

const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

export const MODELS = [
  {
    id: 'HuggingFaceTB/SmolLM2-135M-Instruct',
    name: 'SmolLM2 135M',
    params: 135e6,
    trainTokens: 2e12,
    vocab: 49152,
    context: 8192,
    blurb: 'Small and fast. Works in every modern browser. Gets simple questions right, and plenty wrong.',
    webgpu: { dtype: 'q4f16', fallback: 'q4', mb: 118 },
    wasm: { dtype: 'q8', mb: 137 },
    templateOptions: {},
  },
  {
    id: 'onnx-community/Qwen3-0.6B-ONNX-OPT',
    name: 'Qwen3 0.6B',
    params: 600e6,
    trainTokens: 36e12,
    vocab: 151669,
    context: 32768,
    blurb: 'About 4× bigger, and far better at reading: it answers questions about your file correctly where SmolLM2 makes things up.',
    webgpu: { dtype: 'q4f16', fallback: 'q4', mb: 360 },
    // without WebGPU, a CPU-friendly export of the same model (bigger and slower)
    wasm: { id: 'onnx-community/Qwen3-0.6B-ONNX', dtype: 'q8', mb: 620 },
    // Qwen3 can "think out loud" before answering; we switch that off.
    templateOptions: { enable_thinking: false },
  },
];

export const llm = {
  status: 'none', // none | loading | ready | error
  progress: 0,
  modelInfo: null,
  device: null,
  dtype: null,
  deviceLabel: '',
  tokenizer: null,
  model: null,
  error: null,
};

let lib = null;
export async function loadLib() {
  if (!lib) lib = await import(TRANSFORMERS_URL);
  return lib;
}

// Is a GPU available to web pages? (WebGPU)
let backendPromise = null;
export function detectBackend() {
  backendPromise ||= (async () => {
    try {
      const adapter = navigator.gpu && (await navigator.gpu.requestAdapter());
      if (!adapter) return { webgpu: false, f16: false };
      return { webgpu: true, f16: adapter.features.has('shader-f16') };
    } catch {
      return { webgpu: false, f16: false };
    }
  })();
  return backendPromise;
}

// Track download progress over all the files a model needs.
function progressTracker(onProgress) {
  const files = new Map();
  return (event) => {
    if (event.status === 'progress_total' && event.total) {
      onProgress(event.loaded / event.total);
      return;
    }
    if (event.status === 'progress' && event.total) {
      files.set(event.file, { loaded: event.loaded, total: event.total });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += Math.min(f.loaded, f.total);
        total += f.total;
      }
      onProgress(total ? loaded / total : 0);
    }
  };
}

// Tokenizers are small (a few MB): load one without the model, for the tokenizers chapter.
const tokenizers = new Map();
export async function loadTokenizer(info) {
  if (llm.tokenizer && llm.modelInfo?.id === info.id) return llm.tokenizer;
  if (!tokenizers.has(info.id)) {
    tokenizers.set(info.id, (async () => {
      const { AutoTokenizer } = await loadLib();
      return AutoTokenizer.from_pretrained(info.id);
    })());
  }
  return tokenizers.get(info.id);
}

export async function loadModel(info) {
  if (llm.status === 'loading') return;
  const backend = await detectBackend();
  llm.status = 'loading';
  llm.progress = 0;
  llm.modelInfo = info;
  llm.error = null;
  emit('llm', llm);
  const onProgress = progressTracker((p) => {
    llm.progress = p;
    emit('llm', llm);
  });
  try {
    const { AutoModelForCausalLM } = await loadLib();
    const tokenizer = await loadTokenizer(info);
    const attempts = [];
    if (backend.webgpu && info.webgpu) attempts.push(['webgpu', backend.f16 ? info.webgpu.dtype : info.webgpu.fallback, info.id]);
    if (info.wasm) attempts.push(['wasm', info.wasm.dtype, info.wasm.id || info.id]);
    // free the previous model's memory before loading another
    if (llm.model) {
      await llm.model.dispose?.();
      llm.model = null;
      llm.tokenizer = null;
    }
    let lastError = null;
    for (const [device, dtype, repo] of attempts) {
      try {
        llm.model = await AutoModelForCausalLM.from_pretrained(repo, { device, dtype, progress_callback: onProgress });
        llm.device = device;
        llm.dtype = dtype;
        llm.deviceLabel = device === 'webgpu' ? 'on your GPU' : 'on your CPU';
        save('llm', { id: info.id, repo });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        console.warn(`Loading ${info.id} on ${device} failed, trying the next option`, err);
      }
    }
    if (lastError) throw lastError;
    llm.tokenizer = tokenizer;
    llm.status = 'ready';
    llm.progress = 1;
  } catch (err) {
    llm.status = 'error';
    llm.error = err.message || String(err);
  }
  emit('llm', llm);
}

// After a reload, load the model you had again, but only if its files are still
// in the browser's cache: a reload should never start a big download by itself.
export async function restoreModel() {
  const saved = load('llm');
  const info = saved && MODELS.find((m) => m.id === saved.id);
  if (!info || llm.status !== 'none' || !(await isCached(saved.repo))) return;
  if (llm.status === 'none') loadModel(info);
}

async function isCached(repo) {
  try {
    const { env } = await loadLib();
    const cache = await caches.open(env.cacheKey || 'transformers-cache');
    return (await cache.keys()).some((r) => r.url.includes(`/${repo}/`) && r.url.includes('.onnx'));
  } catch {
    return false;
  }
}

// Only one model call at a time: the model can't run two things at once.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// Show a token's text with its spaces and line breaks visible.
export function tokenText(tokenizer, id) {
  return tokenizer.decode([Number(id)], { skip_special_tokens: false });
}

// One forward pass: the raw scores (logits) for every token in the vocabulary.
export function nextTokenLogits(text) {
  return exclusive(async () => {
    const { tokenizer, model } = llm;
    const inputs = tokenizer(text, { add_special_tokens: false });
    const out = await model(inputs);
    const logits = Float32Array.from(out.logits.slice(null, -1, null).to('float32').data);
    for (const t of Object.values(out)) if (t?.location === 'gpu-buffer') t.dispose();
    return { logits, ids: Array.from(inputs.input_ids.data, Number) };
  });
}

export function encode(text) {
  return Array.from(llm.tokenizer(text, { add_special_tokens: false }).input_ids.data, Number);
}

export function chatPrompt(messages) {
  return llm.tokenizer.apply_chat_template(messages, {
    tokenize: false,
    add_generation_prompt: true,
    ...llm.modelInfo.templateOptions,
  });
}

// Let the model write, streaming the text as it goes.
// Returns { text, raw } where raw also includes special tokens like <|im_end|>.
export function generate(prompt, { maxNewTokens = 200, temperature = 0.7, onText = () => {} } = {}) {
  return exclusive(async () => {
    const { TextStreamer } = await loadLib();
    const { tokenizer, model } = llm;
    const inputs = tokenizer(prompt, { add_special_tokens: false });
    const promptLength = inputs.input_ids.dims[1];
    let text = '';
    const streamer = new TextStreamer(tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (piece) => {
        text += piece;
        onText(text);
      },
    });
    const sequences = await model.generate({
      ...inputs,
      max_new_tokens: maxNewTokens,
      do_sample: temperature > 0,
      temperature: Math.max(temperature, 0.01),
      top_k: 40,
      repetition_penalty: 1.1,
      streamer,
    });
    const ids = Array.from(sequences.data, Number).slice(promptLength);
    const raw = tokenizer.decode(ids, { skip_special_tokens: false });
    return { text: tokenizer.decode(ids, { skip_special_tokens: true }).trim(), raw };
  });
}
