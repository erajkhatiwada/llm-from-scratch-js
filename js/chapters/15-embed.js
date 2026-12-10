import { h, clear, fmtInt, showTip, codeBlock } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, note, statusPill, icon, announce } from '../lib/ui.js';
import { Scatter } from '../lib/charts.js';
import { pca2d } from '../lib/pca.js';
import { state, on } from '../state.js';
import { rag, loadEmbedder, embed, chunkText, dot, MAX_CHUNKS, saveIndex } from '../real/rag.js';

export const meta = {
  id: 'embed',
  part: 4,
  title: 'Chunks and embeddings',
  promise: 'Split your file into chunks and find them by meaning, not keywords.',
  minutes: 5,
};

const PAIRS = [
  ['The dog chased the ball in the park.', 'A puppy ran after a toy outside.'],
  ['The dog chased the ball in the park.', 'Interest rates rose by half a percent.'],
  ['I love this café\'s coffee.', 'I hate this café\'s coffee.'],
];

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const offs = [];
  let size = rag.chunkSize || (state.data.kind === 'csv' ? 300 : 500);
  let chunks = [];
  let embedding = false;
  let selected = -1; // the chunk picked on the map

  // ---- meaning as numbers
  const a = h('input', { type: 'text', id: 'sim-a', value: PAIRS[0][0] });
  const b = h('input', { type: 'text', id: 'sim-b', value: PAIRS[0][1] });
  const simOut = h('div', { style: { marginTop: '12px' }, 'aria-live': 'polite' });
  const modelStatus = h('span');
  const modelBox = h('div');
  async function compare() {
    if (rag.status !== 'ready') return;
    try {
      const [va, vb] = await embed([a.value, b.value]);
      const s = dot(va, vb);
      simOut.replaceChildren(
        h('div', { class: 'row' }, h('b', { style: { fontSize: '24px', fontFamily: 'var(--mono)' } }, s.toFixed(2)), h('span', { class: 'muted' }, 'similarity (1 = same meaning, around 0 = unrelated)')),
        h('div', { class: 'bar-track', style: { marginTop: '6px', height: '12px' }, 'aria-hidden': 'true' }, h('span', { class: 'bar-fill', style: { width: `${Math.max(0, s) * 100}%`, background: 'var(--series-1)' } })),
        h('p', { class: 'muted small mono', style: { marginTop: '8px' } }, `First 6 of 384 numbers for the first sentence: [${Array.from(va.slice(0, 6), (v) => v.toFixed(3)).join(', ')}, …]`));
    } catch (err) {
      simOut.replaceChildren(h('p', { class: 'error', role: 'alert' }, `Couldn't compare them: ${err.message}`));
    }
  }

  // ---- chunking
  const chunkBox = h('div', { class: 'chunks', tabindex: '0', 'aria-label': 'Chunks of your file' });
  const chunkInfo = h('p', { class: 'muted small', role: 'status' });
  function rechunk() {
    chunks = chunkText(state.data.text, state.data.kind, size);
    clear(chunkBox);
    const mark = isIndexed() ? selected : -1; // the picked chunk is only in this list if it's the embedded one
    chunks.slice(0, 60).forEach((c, i) => chunkBox.append(h('div', { class: `chunk${i === mark ? ' selected' : ''}`, 'data-i': i },
      h('div', { class: 'chunk-head' }, h('span', {}, `Chunk #${i + 1}`), h('span', {}, `${fmtInt(c.text.length)} chars`)), h('p', {}, c.text))));
    const avg = chunks.length ? Math.round(chunks.reduce((t, c) => t + c.text.length, 0) / chunks.length) : 0;
    chunkInfo.textContent = `${fmtInt(chunks.length)} chunks, about ${fmtInt(avg)} characters each${chunks.length >= MAX_CHUNKS ? ` (capped at ${MAX_CHUNKS}: only the start of a long file is used)` : ''}${state.data.kind === 'csv' ? '' : '. Neighboring chunks share one sentence'}${chunks.length > 60 ? '. Showing the first 60' : ''}.`;
    renderIndexStatus();
  }

  // ---- embed + map
  const indexButton = h('button', { class: 'primary', onclick: buildIndex }, 'Embed all chunks');
  const indexStatus = h('span');
  const indexNote = h('div', { 'aria-live': 'polite' });
  const indexProgress = h('div');
  const picked = h('div', { 'aria-live': 'polite' });
  const scatter = new Scatter({
    height: matchMedia('(max-width: 599px)').matches ? 300 : 380,
    groups: ['chunks of your file'],
    onHover: (i, e) => showTip(e, h('div', {}, h('div', { class: 'tip-title' }, `Chunk #${i + 1}`), rag.chunks[i].text.slice(0, 220) + (rag.chunks[i].text.length > 220 ? '…' : ''), h('div', { class: 'muted' }, 'Click or press Enter to read it'))),
    onClick: (i) => pick(i),
  });
  const mapBox = h('div', { style: { marginTop: '14px' } });

  const forThisFile = () => rag.vectors.length && rag.dataName === state.data.name;
  const isIndexed = () => forThisFile() && rag.chunkSize === size;

  function renderIndexStatus() {
    clear(indexNote);
    indexButton.disabled = rag.status !== 'ready' || embedding;
    if (embedding) {
      indexStatus.replaceChildren(statusPill('running', 'Embedding'));
      return;
    }
    if (isIndexed()) {
      indexStatus.replaceChildren(statusPill('done', `Embedded · ${fmtInt(rag.chunks.length)} chunks`));
      indexButton.replaceChildren(icon('restart'), 'Embed again');
    } else if (forThisFile()) {
      indexStatus.replaceChildren(statusPill('stale', 'Out of date'));
      indexNote.append(h('p', { class: 'stale-note' }, `The map below was embedded with chunks of ${fmtInt(rag.chunkSize)} characters; the slider says ${fmtInt(size)}. Embed again to use the new chunks. Until then, chapter 16 searches the old ones.`));
      indexButton.replaceChildren('Embed the new chunks');
    } else {
      indexStatus.replaceChildren(statusPill('idle', 'Not embedded yet'));
      indexButton.replaceChildren('Embed all chunks');
    }
    if (rag.status !== 'ready') indexNote.append(h('p', { class: 'muted small' }, 'Waiting for the embedding model (step above).'));
  }

  async function buildIndex() {
    if (embedding) return;
    embedding = true;
    renderIndexStatus();
    const these = chunks;
    const chunkSize = size;
    const bar = h('span', { style: { width: '0%' } });
    const track = h('div', { class: 'progress', style: { height: '8px' }, role: 'progressbar', 'aria-label': 'Embedding chunks', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0 }, bar);
    indexProgress.replaceChildren(h('p', { class: 'muted small' }, `Embedding ${fmtInt(these.length)} chunks on your device…`), track);
    try {
      const vectors = await embed(these.map((c) => c.text), (p) => {
        bar.style.width = `${p * 100}%`;
        track.setAttribute('aria-valuenow', String(Math.round(p * 100)));
      });
      rag.chunks = these;
      rag.vectors = vectors;
      rag.dataName = state.data.name;
      rag.chunkSize = chunkSize;
      saveIndex();
      clear(indexProgress);
      selected = -1;
      announce(`Embedded ${these.length} chunks.`);
      renderMap();
    } catch (err) {
      indexProgress.replaceChildren(h('div', { class: 'error error-box', role: 'alert' },
        h('span', {}, `Embedding stopped: ${err.message}`),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: buildIndex }, icon('restart'), 'Try again'))));
    } finally {
      embedding = false;
      renderIndexStatus();
      rechunk();
    }
  }

  function pick(i) {
    selected = i;
    scatter.selected = i;
    scatter.draw();
    const c = rag.chunks[i];
    picked.replaceChildren(h('div', { class: 'chunk selected full' },
      h('div', { class: 'chunk-head' }, h('span', {}, `Chunk #${i + 1} (picked on the map)`), h('span', {}, `${fmtInt(c.text.length)} chars`)),
      h('p', {}, c.text)));
    chunkBox.querySelectorAll('.chunk.selected').forEach((el) => el.classList.remove('selected'));
    if (isIndexed()) chunkBox.querySelector(`[data-i="${i}"]`)?.classList.add('selected');
  }

  function renderMap() {
    if (!forThisFile()) {
      mapBox.replaceChildren(h('p', { class: 'muted small' }, 'The map appears here once the chunks are embedded.'));
      clear(picked);
      return;
    }
    const xy = pca2d(rag.vectors);
    mapBox.replaceChildren(scatter.el,
      h('p', { class: 'chart-help' }, `Each dot is one chunk. Chunks about similar things land near each other. This is a 2D projection of 384 numbers (PCA), so it is only a rough picture: real distances are measured on all 384. Hover, tap, or focus the map and use the arrow keys; click or press Enter to read a chunk.`));
    scatter.selected = selected;
    scatter.setData(xy.map(([x, y]) => ({ x, y, group: 0 })));
    if (selected >= 0 && selected < rag.chunks.length) pick(selected);
    else clear(picked);
  }

  function renderModelStatus() {
    clear(modelBox);
    if (rag.status === 'ready') {
      modelStatus.replaceChildren(statusPill('done', 'Embedding model loaded'));
      modelBox.append(h('p', { class: 'muted small' }, 'all-MiniLM-L6-v2: 23 MB, running on your device\'s processor.'));
      renderIndexStatus();
      compare();
      return;
    }
    if (rag.status === 'loading') {
      modelStatus.replaceChildren(statusPill('running', `Downloading ${Math.round(rag.progress * 100)}%`));
      modelBox.append(h('div', { class: 'progress', style: { height: '8px' }, role: 'progressbar', 'aria-label': 'Embedding model download', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(rag.progress * 100) },
        h('span', { style: { width: `${rag.progress * 100}%` } })));
      return;
    }
    if (rag.status === 'error') {
      modelStatus.replaceChildren(statusPill('error', 'Failed'));
      modelBox.append(h('p', { class: 'error', role: 'alert' }, `Couldn't load the embedding model: ${rag.error}`));
    } else {
      modelStatus.replaceChildren(statusPill('idle', 'Not loaded'));
    }
    modelBox.append(h('button', { class: 'primary', onclick: loadEmbedder }, icon(rag.status === 'error' ? 'restart' : 'download'), rag.status === 'error' ? 'Try again' : 'Download the embedding model (23 MB)'));
  }

  a.addEventListener('change', compare);
  b.addEventListener('change', compare);

  root.append(
    bigIdea('To answer questions about your file, the model first needs the right part of it, because it can only read so much at once. So we cut the file into small chunks and turn each chunk into an ', term('embedding'), ': a list of numbers that captures what it\'s about. Similar meanings end up as similar numbers.'),
    section('Meaning as numbers',
      h('p', {}, 'This uses a second, much smaller model with just one job: turning a sentence into 384 numbers.'),
      lab({ title: 'Compare two sentences', status: modelStatus },
        modelBox,
        h('label', { class: 'field-label', for: 'sim-a', style: { marginTop: '8px' } }, 'First sentence'), a,
        h('label', { class: 'field-label', for: 'sim-b', style: { marginTop: '10px' } }, 'Second sentence'), b,
        h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { onclick: compare }, 'Compare'),
          PAIRS.map(([x, y], i) => h('button', { class: 'small', onclick: () => { a.value = x; b.value = y; compare(); } }, `Example ${i + 1}`))),
        simOut,
        tryThis('Example 1 shares almost no words but means nearly the same thing. Example 2 shares words but not meaning.', 'Example 3: "love" vs "hate" still scores high. Embeddings capture the topic more than the opinion, a known weak spot.'))),
    section('Cut your file into chunks',
      h('p', {}, state.data.kind === 'csv'
        ? 'Your file is a CSV, so each row becomes a line like "column: value | column: value", and rows are grouped into chunks.'
        : 'Your file is cut between sentences into chunks of about the size you pick. The last sentence of each chunk is repeated at the start of the next (an overlap), so an idea split across the cut isn\'t lost.'),
      lab('Chunks',
        h('div', { style: { maxWidth: '380px' } }, slider({ label: 'Chunk size (characters)', min: 150, max: 1500, step: 50, value: size, oninput: (v) => { size = v; rechunk(); } })),
        chunkInfo, chunkBox),
      note('Chunk size is a trade-off. Too small and a chunk lacks context; too big and it mixes several topics, so its embedding is a blurry average.')),
    section('Embed every chunk',
      lab({ title: 'Embed and map', status: indexStatus },
        h('div', { class: 'row' }, indexButton), indexNote, indexProgress, mapBox, picked),
      h('p', {}, 'Now every chunk has a position in "meaning space". In the next chapter your question gets embedded the same way, and we fetch the chunks closest to it.'),
      codeBlock('Show me the code: chunking and search', chunkText, dot)),
  );

  rechunk();
  renderModelStatus();
  renderMap();
  if (rag.status === 'none') loadEmbedder();
  offs.push(on('rag', renderModelStatus));
  return () => offs.forEach((off) => off());
}
