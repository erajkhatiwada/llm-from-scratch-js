import { h, clear, fmtInt, showTip, copyText } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, tryThis, slider, misconception, segmented, chapterNumber, prereq, statusPill, icon, announce } from '../lib/ui.js';
import { Scatter } from '../lib/charts.js';
import { pca2d } from '../lib/pca.js';
import { state, on } from '../state.js';
import { rag, embed, search, loadEmbedder } from '../real/rag.js';
import { llm, MODELS, loadModel, chatPrompt, generate } from '../real/llm.js';
import { highlightPrompt } from './14-chat.js';

export const meta = {
  id: 'ask',
  part: 4,
  title: 'Ask your file',
  promise: 'Ask questions about your file and see the exact prompt the LLM gets.',
  minutes: 6,
};

const SUGGESTIONS = {
  cafe: ['What time does the café open on Sunday?', 'Can I bring my dog inside?', 'How much is a cinnamon bun?', 'What is the Wi-Fi password?'],
  pets: ['Which pets are good with children?', 'How old is Biscuit?', 'Which cats cost less than 100 dollars to adopt?'],
};

const SYSTEM_RAG = 'Answer the question using only the context below. If the answer is not in the context, say "I don\'t know". Keep it short.';

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  const offs = [];
  const indexed = () => rag.vectors.length && rag.dataName === state.data.name;
  let k = 3;
  let wrongChunks = false;
  let busy = false;
  let lastAsked = null; // { q, k, wrongChunks } behind the results on screen
  let picked = [];
  let selected = -1; // index into picked

  // ---- status of the three things RAG needs
  const statusRow = h('div', { class: 'rag-status', role: 'group', 'aria-label': 'What this chapter uses' });
  function renderStatusRow() {
    const modelPill = llm.status === 'ready' ? statusPill('done', `Model: ${llm.modelInfo.name}`)
      : llm.status === 'loading' ? statusPill('running', `Model: downloading ${Math.round(llm.progress * 100)}%`)
        : llm.status === 'error' ? statusPill('error', 'Model: failed to load')
          : statusPill('idle', 'Model: not loaded');
    const indexPill = indexed() ? statusPill('done', `Index: ${fmtInt(rag.chunks.length)} chunks of ~${fmtInt(rag.chunkSize)} characters`) : statusPill('idle', 'Index: not built');
    statusRow.replaceChildren(modelPill, statusPill('done', `File: ${state.data.name}`), indexPill);
  }

  const checklist = h('div');
  const body = h('div');

  function renderChecklist() {
    renderStatusRow();
    renderModelNote();
    if (askButton) askButton.disabled = busy || llm.status !== 'ready';
    if (body.firstChild && indexed()) {
      clear(checklist);
      return; // already asking; a model switch shows in the note
    }
    if (indexed() && llm.status === 'ready') {
      clear(checklist);
      buildBody();
      return;
    }
    const item = (ok, text, ...action) => h('li', {}, h('span', { class: ok ? 'done' : 'muted' }, icon(ok ? 'check' : 'dot')),
      h('div', {}, h('span', {}, text, h('span', { class: 'visually-hidden' }, ok ? ' (done)' : ' (to do)')), ok ? null : h('div', { class: 'row', style: { marginTop: '6px' } }, ...action)));
    const modelAction = llm.status === 'loading'
      ? [h('div', { class: 'progress', style: { height: '8px', width: 'min(320px, 100%)' }, role: 'progressbar', 'aria-label': `${llm.modelInfo.name} download`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(llm.progress * 100) },
        h('span', { style: { width: `${llm.progress * 100}%` } })), h('span', { class: 'muted small' }, `Downloading ${llm.modelInfo.name}: ${Math.round(llm.progress * 100)}%`)]
      : [
        llm.status === 'error' ? h('span', { class: 'error small', role: 'alert' }, `Couldn't load it: ${llm.error}`) : null,
        h('button', { class: 'small primary', onclick: () => loadModel(MODELS[1]) }, icon('download'), `${MODELS[1].name} (recommended)`),
        h('button', { class: 'small', onclick: () => loadModel(MODELS[0]) }, `or the smaller ${MODELS[0].name}`),
      ];
    checklist.replaceChildren(prereq('Two things first',
      h('ul', { class: 'checklist' },
        item(indexed(), 'Your file is cut into chunks and embedded.', h('a', { class: 'button small primary', href: '#/embed' }, `Do it in chapter ${chapterNumber('embed')}`, icon('right'))),
        item(llm.status === 'ready', 'A real LLM is loaded.', ...modelAction)),
      h('p', { class: 'muted small', style: { margin: 0 } }, `Reading a document well takes a slightly bigger model: in our tests ${MODELS[1].name} answered every café question correctly, while ${MODELS[0].name} made most answers up.`)));
  }

  // Be upfront when the tiny model is loaded: it often ignores the chunks.
  const modelNote = h('div');
  function renderModelNote() {
    clear(modelNote);
    if (llm.status === 'loading') {
      modelNote.append(h('p', { class: 'muted small' }, statusPill('running', 'Loading'), ` ${llm.modelInfo.name}: ${Math.round(llm.progress * 100)}%. Ask works again when it's ready.`));
      return;
    }
    if (llm.status !== 'ready' || llm.modelInfo.id !== MODELS[0].id) return;
    modelNote.append(h('div', { class: 'misconception' },
      h('strong', {}, 'Heads up: '),
      `${MODELS[0].name} is too small to read reliably: even with the right chunk in its prompt, it often makes up an answer. For good answers, switch models. `,
      h('button', { class: 'small primary', onclick: () => loadModel(MODELS[1]) }, `Switch to ${MODELS[1].name}`)));
  }

  // ---- the workspace, once everything is ready
  let askButton = null;
  const question = h('input', { type: 'text', id: 'rag-question', autocomplete: 'off' });
  const askStatus = h('span');
  const staleNote = h('div', { 'aria-live': 'polite' });
  const STAGES = [['retrieve', 'Retrieve'], ['augment', 'Augment'], ['generate', 'Generate']];
  const stageEls = {};
  const stepper = h('ol', { class: 'stepper', 'aria-label': 'Progress' }, STAGES.map(([key, name]) => {
    const label = h('span', { class: 'state' }, 'waiting');
    const li = h('li', {}, h('b', {}, name), label);
    stageEls[key] = { li, label };
    return li;
  }));
  const setStage = (key, kind, text) => {
    const { li, label } = stageEls[key];
    li.className = kind ? `is-${kind}` : '';
    label.textContent = text;
    if (kind === 'running') li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  };
  const evidence = h('ol', { class: 'evidence-list', 'aria-label': 'Retrieved chunks, best first' });
  const evidenceHelp = h('p', { class: 'muted small' }, 'Ask a question to see which chunks are retrieved.');
  const scatter = new Scatter({
    height: matchMedia('(max-width: 599px)').matches ? 280 : 320,
    groups: ['chunks of your file', 'your question'],
    onHover: (i, e) => {
      if (i >= rag.chunks.length) return showTip(e, 'Your question');
      const j = picked.findIndex((p) => p.index === i);
      showTip(e, h('div', {}, h('div', { class: 'tip-title' }, `Chunk #${i + 1}${j >= 0 ? ` (retrieved, #${j + 1})` : ''}`), rag.chunks[i].text.slice(0, 200) + (rag.chunks[i].text.length > 200 ? '…' : '')));
    },
    onClick: (i) => {
      const j = picked.findIndex((p) => p.index === i);
      if (j >= 0) select(j, true);
    },
  });
  const promptView = h('div', { class: 'prompt-view', tabindex: '0', 'aria-label': 'The exact prompt' }, h('span', { class: 'muted' }, 'The prompt appears here after you ask.'));
  let promptText = '';
  const copyPrompt = h('button', { type: 'button', class: 'small', disabled: true, onclick: () => copyText(promptText, copyPrompt) }, icon('copy'), 'Copy prompt');
  const answerPanel = (title) => {
    const status = h('span');
    const box = h('div', { class: 'answer', 'aria-live': 'polite' }, h('span', { class: 'muted' }, 'Not asked yet.'));
    return { status, box, el: h('section', { class: 'answer-panel', 'aria-label': title }, h('header', {}, h('h3', {}, title), status), box) };
  };
  const without = answerPanel('Without your file');
  const withFile = answerPanel('With your file (RAG)');

  function select(j, fromMap = false) {
    selected = j;
    [...evidence.querySelectorAll('.evidence')].forEach((el, i) => el.setAttribute('aria-pressed', String(i === j)));
    scatter.selected = picked[j]?.index ?? -1;
    scatter.draw();
    if (fromMap) evidence.querySelectorAll('.evidence')[j]?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function current() {
    return { q: question.value.trim(), k, wrongChunks };
  }
  function renderStale() {
    clear(staleNote);
    if (!lastAsked || busy) return;
    const now = current();
    if (now.q === lastAsked.q && now.k === lastAsked.k && now.wrongChunks === lastAsked.wrongChunks) return;
    staleNote.append(h('p', { class: 'stale-note' }, statusPill('stale', 'Out of date'),
      `The results below are for "${lastAsked.q}" (${lastAsked.k} ${lastAsked.wrongChunks ? 'worst' : 'best'}-matching chunk${lastAsked.k === 1 ? '' : 's'}).`,
      h('button', { type: 'button', class: 'small primary', onclick: ask }, 'Ask again')));
  }

  function buildBody() {
    const ideas = SUGGESTIONS[state.data.sampleId] || ['What is this text about?', 'Summarize the main points.'];
    question.value = ideas[0];
    question.addEventListener('input', renderStale);
    askButton = h('button', { type: 'submit', class: 'primary' }, 'Ask');
    askButton.disabled = llm.status !== 'ready';
    const form = h('form', { class: 'chat-form', onsubmit: (e) => {
      e.preventDefault();
      ask();
    } }, question, askButton);
    body.append(
      section('Ask a question',
        lab({ title: 'Ask your file', status: askStatus },
          h('label', { class: 'field-label', for: 'rag-question' }, 'Your question'),
          form,
          h('div', { class: 'row', style: { marginTop: '8px' } }, h('span', { class: 'muted small' }, 'Examples:'),
            ideas.map((q) => h('button', { type: 'button', class: 'small', onclick: () => { question.value = q; ask(); } }, q))),
          modelNote,
          h('div', { class: 'lab-grid', style: { marginTop: '14px', alignItems: 'end' } },
            slider({ label: 'Chunks to retrieve', min: 1, max: 6, step: 1, value: k, oninput: (v) => { k = v; renderStale(); } }),
            h('div', {},
              h('div', { class: 'field-label' }, 'Which chunks'),
              segmented([['right', 'Best-matching'], ['wrong', 'Worst-matching (experiment)']], 'right', (v) => { wrongChunks = v === 'wrong'; renderStale(); }, { label: 'Which chunks' }))),
          h('p', { class: 'muted small' }, '"Worst-matching" deliberately hands the model the least related chunks, to show what bad retrieval does. A real system never does this.'),
          stepper,
          staleNote)),
      section('1. Retrieve: find the closest chunks',
        h('p', {}, 'Your question is embedded like the chunks were, and compared with every chunk. The score is ', h('b', {}, 'similarity'), ' (how close in meaning, from about 0 to 1), not how sure anyone is that the chunk holds the answer.'),
        lab('Evidence',
          h('div', { class: 'lab-grid' },
            h('div', {}, evidenceHelp, evidence),
            h('div', {}, scatter.el,
              h('p', { class: 'chart-help' }, 'The star is your question; lines point to the retrieved chunks. A 2D projection of 384 numbers, so only a rough picture. Click a retrieved chunk here or in the list to compare.'))))),
      section('2. Augment: paste them into the prompt',
        h('p', {}, 'The retrieved chunks are pasted into the prompt, with an instruction to answer only from them. This is the exact text the model receives:'),
        lab('The exact prompt',
          h('div', { class: 'row spread', style: { marginBottom: '8px' } },
            h('div', { class: 'key-list', style: { margin: 0 }, 'aria-label': 'Key' },
              h('span', {}, h('span', { class: 'key special' }), 'special marker tokens'),
              h('span', {}, h('span', { class: 'key ctx' }), 'the chunks from your file')),
            copyPrompt),
          promptView)),
      section('3. Generate: answer with and without your file',
        lab('Answers', h('div', { class: 'answers' }, without.el, withFile.el)),
        misconception('the model just learned your file.', 'not a single parameter changed. It read the pasted chunks, the same way you would read notes before answering. Close the tab and it\'s all gone.'),
        misconception('a fluent, confident answer is a correct one.', 'look at the "without" answer: smooth and sure, and made up. Switch to worst-matching chunks and watch what bad retrieval does to the "with" answer.'),
        tryThis('Ask something that is not in your file. Does it admit it doesn\'t know?', 'Set "chunks to retrieve" to 1 and ask a question whose answer is spread over two places.', `Ask the same question with ${MODELS[0].name} and with ${MODELS[1].name}.`)),
    );
    for (const p of [without, withFile]) p.status.replaceChildren(statusPill('idle', 'Not asked'));
    askStatus.replaceChildren(statusPill('idle', 'Ready'));
  }

  function renderEvidence() {
    clear(evidence);
    evidenceHelp.textContent = `${picked.length} ${wrongChunks ? 'worst' : 'best'}-matching chunk${picked.length === 1 ? '' : 's'} of ${fmtInt(rag.chunks.length)}, ${wrongChunks ? 'least' : 'most'} similar first.`;
    picked.forEach((p, j) => evidence.append(h('li', {}, h('button', {
      type: 'button',
      class: 'evidence',
      'aria-pressed': 'false',
      onclick: () => select(selected === j ? -1 : j),
    },
    h('span', { class: 'rank' }, `#${j + 1}`),
    h('span', { class: 'ev-head' }, h('b', {}, `Chunk #${p.index + 1}`),
      h('span', {}, `similarity ${p.score.toFixed(2)}`),
      h('span', { class: 'sim-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.max(0, Math.min(1, p.score)) * 100}%` } })),
      h('span', {}, `${fmtInt(rag.chunks[p.index].text.length)} chars`)),
    h('span', { class: 'ev-text' }, rag.chunks[p.index].text)))));
  }

  async function answer(panel, prompt) {
    panel.status.replaceChildren(statusPill('running', 'Writing'));
    panel.box.textContent = '';
    panel.box.classList.add('streaming');
    try {
      const r = await generate(prompt, { maxNewTokens: 120, temperature: 0.3, onText: (t) => { panel.box.textContent = t; } });
      panel.box.textContent = r.text || '(no answer)';
      panel.status.replaceChildren(statusPill('done', 'Done'));
      return true;
    } catch (err) {
      panel.box.replaceChildren(h('span', { class: 'error' }, `Couldn't write this answer: ${err.message}`));
      panel.status.replaceChildren(statusPill('error', 'Failed'));
      return false;
    } finally {
      panel.box.classList.remove('streaming');
    }
  }

  async function ask() {
    if (busy || !question.value.trim() || llm.status !== 'ready') return;
    busy = true;
    askButton.disabled = true;
    askButton.setAttribute('aria-busy', 'true');
    const asked = current();
    lastAsked = asked;
    clear(staleNote);
    askStatus.replaceChildren(statusPill('running', 'Working'));
    for (const [key] of STAGES) setStage(key, '', 'waiting');
    for (const p of [without, withFile]) {
      p.status.replaceChildren(statusPill('idle', 'Waiting'));
      p.box.replaceChildren(h('span', { class: 'muted' }, 'Waiting for the earlier steps…'));
    }
    let stage = 'retrieve';
    try {
      setStage('retrieve', 'running', 'embedding the question…');
      await loadEmbedder(); // after a reload, the index is saved but this small model isn't loaded yet
      if (rag.status !== 'ready') throw new Error(rag.error || 'the embedding model did not load');
      const [qv] = await embed([asked.q]);
      const ranked = search(qv, rag.vectors.length);
      picked = asked.wrongChunks ? ranked.slice(-asked.k).reverse() : ranked.slice(0, asked.k);
      selected = -1;

      // map: all chunks plus the question, squashed to 2D together
      const xy = pca2d([...rag.vectors, qv]);
      const qi = xy.length - 1;
      const pickedSet = new Set(picked.map((p) => p.index));
      scatter.selected = -1;
      scatter.setData(xy.map(([x, y], i) => (i === qi
        ? { x, y, group: 1, star: true, big: true }
        : { x, y, group: 0, faded: !pickedSet.has(i), big: pickedSet.has(i) })), picked.map((p) => [qi, p.index]));
      renderEvidence();
      setStage('retrieve', 'done', `${picked.length} chunk${picked.length === 1 ? '' : 's'} found`);

      stage = 'augment';
      setStage('augment', 'running', 'building the prompt…');
      const context = picked.map((p) => rag.chunks[p.index].text).join('\n\n');
      const ragPrompt = chatPrompt([
        { role: 'system', content: SYSTEM_RAG },
        { role: 'user', content: `Context:\n${context}\n\nQuestion: ${asked.q}` },
      ]);
      const plainPrompt = chatPrompt([
        { role: 'system', content: 'Answer the question. Keep it short.' },
        { role: 'user', content: asked.q },
      ]);
      promptText = ragPrompt;
      copyPrompt.disabled = false;
      promptView.replaceChildren(...highlightPrompt(ragPrompt, { contextText: context }));
      setStage('augment', 'done', 'prompt ready');

      stage = 'generate';
      setStage('generate', 'running', 'answer 1 of 2…');
      withFile.box.replaceChildren(h('span', { class: 'muted' }, 'Waiting for the other answer: the model writes one at a time.'));
      const ok1 = await answer(without, plainPrompt);
      setStage('generate', 'running', 'answer 2 of 2…');
      const ok2 = await answer(withFile, ragPrompt);
      setStage('generate', ok1 && ok2 ? 'done' : 'error', ok1 && ok2 ? 'both answers written' : 'an answer failed');
      askStatus.replaceChildren(ok1 && ok2 ? statusPill('done', 'Answered') : statusPill('error', 'Partly failed'));
      announce(ok1 && ok2 ? 'Both answers are ready.' : 'One of the answers failed.', { assertive: !(ok1 && ok2) });
    } catch (err) {
      setStage(stage, 'error', 'failed');
      askStatus.replaceChildren(statusPill('error', 'Failed'));
      const msg = h('p', { class: 'error', role: 'alert' }, `The ${stage} step failed: ${err.message}. `, h('button', { type: 'button', class: 'small', onclick: ask }, icon('restart'), 'Try again'));
      staleNote.replaceChildren(msg);
      for (const p of [without, withFile]) {
        p.status.replaceChildren(statusPill('idle', 'Not written'));
        p.box.replaceChildren(h('span', { class: 'muted' }, 'Not written: an earlier step failed.'));
      }
    } finally {
      busy = false;
      askButton.disabled = llm.status !== 'ready';
      askButton.removeAttribute('aria-busy');
    }
  }

  const milestone = (part, title, ...items) => h('li', {}, h('b', {}, `Part ${part}: ${title}. `), ...items);
  root.append(
    bigIdea('This is ', term('rag', 'RAG'), ' (retrieval-augmented generation), the way most "chat with your documents" tools work: find the chunks closest to the question, paste them into the prompt, and let the model answer from them.'),
    statusRow,
    checklist, body,
    section('What you built',
      h('ol', { class: 'milestones' },
        milestone(1, 'Text becomes numbers', 'You turned text into numbers and built a tokenizer.'),
        milestone(2, 'Build a tiny GPT', 'You built a counting model, measured its surprise (the loss), learned the same table by nudging numbers, then trained a real GPT with attention, from scratch, on your own file, and looked inside it.'),
        milestone(3, 'A real LLM in your browser', 'You ran a real LLM, picked its tokens yourself, and saw that chat is just text with markers, and that "memory" is the transcript.'),
        milestone(4, 'Chat with your file', 'You gave an LLM your file without training it, using embeddings and retrieval.')),
      h('p', {}, 'Every chatbot you use is these pieces, scaled up. Want to go deeper? Andrej Karpathy\'s ',
        h('a', { href: 'https://karpathy.ai/zero-to-hero.html', target: '_blank', rel: 'noopener' }, 'Neural Networks: Zero to Hero'),
        ' builds the same things step by step in Python. This site\'s code is plain JavaScript: open any "Show me the code" box to read it.')),
  );

  renderChecklist();
  if (indexed()) loadEmbedder(); // so it's ready by the time you ask
  offs.push(on('llm', renderChecklist), on('rag', renderChecklist));
  return () => offs.forEach((off) => off());
}
