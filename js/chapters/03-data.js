import { h, clear, fmtInt, showChar, tipOn, codeBlock } from '../lib/dom.js';
import { bigIdea, section, lab, rollingStat, note, term, chapterLink, chapterNumber, chaptersInPart, statusPill, icon, confirmDialog, announce } from '../lib/ui.js';
import { SAMPLES, readFile, loadSample, ACCEPT, MAX_CHARS } from '../lib/data.js';
import { CharTokenizer } from '../lib/tokenizer.js';
import { state, setData, on, canTrain } from '../state.js';
import { rag } from '../real/rag.js';

// The text whose numbers were last rolled in, so they only roll for a new text.
let counted = null;

export const meta = {
  id: 'data',
  part: 1,
  title: 'Your text, as numbers',
  promise: 'Pick the text your model will learn from, and see it the way the model will.',
  minutes: 3,
};

export function render(root) {
  const fileInput = h('input', {
    type: 'file',
    accept: ACCEPT,
    hidden: true,
    onchange: () => {
      if (fileInput.files[0]) useFile(fileInput.files[0]);
      fileInput.value = ''; // picking the same file again still counts
    },
  });
  const message = h('div', { role: 'status' });
  const current = h('div');
  const summary = h('div');
  let busy = false;

  const drop = h('div', {
    class: 'dropzone',
    ondragover: (e) => {
      e.preventDefault();
      drop.classList.add('drag');
    },
    ondragleave: () => drop.classList.remove('drag'),
    ondrop: (e) => {
      e.preventDefault();
      drop.classList.remove('drag');
      if (e.dataTransfer.files[0]) useFile(e.dataTransfer.files[0]);
    },
  },
  h('button', { type: 'button', class: 'primary large', onclick: () => fileInput.click() }, icon('file'), 'Choose a file…'),
  h('p', { class: 'muted small' }, 'or drop a text file here'));

  const sampleButtons = SAMPLES.map((s) => h('button', {
    type: 'button',
    class: `sample${state.data?.sampleId === s.id ? ' on' : ''}`,
    'aria-pressed': state.data?.sampleId === s.id ? 'true' : 'false',
    onclick: () => useSample(s),
  }, h('b', {}, s.title), h('span', {}, s.blurb), h('span', {}, `${s.size} · ${s.credit}`)));

  // New text means a new, untrained GPT and a stale file index: ask first if there is work to lose.
  async function okToReplace(name) {
    const g = state.gpt;
    const trained = state.data && g.status !== 'idle' && g.step > 0;
    const indexed = state.data && rag.vectors.length && rag.dataName === state.data.name;
    if (!trained && !indexed) return true;
    return confirmDialog({
      title: `Use ${name} instead?`,
      body: [
        trained ? `Your tiny GPT has trained ${fmtInt(g.step)} steps on ${state.data.name}. New text starts a new GPT from random numbers, and that training is lost.` : null,
        indexed ? `Your file index (chapter ${chapterNumber('embed')}) was built from ${state.data.name}; you'll need to embed the new text again.` : null,
        'Your progress in the chapters is kept.',
      ].filter(Boolean),
      confirm: 'Use the new text',
      cancel: `Keep ${state.data.name}`,
    });
  }

  async function useFile(file) {
    if (busy) return;
    if (!(await okToReplace(file.name))) return;
    busy = true;
    message.replaceChildren(h('p', { class: 'muted' }, statusPill('running', 'Reading'), ` ${file.name}…`));
    try {
      const data = await readFile(file);
      if (!data.text.trim()) throw new Error(`${file.name} looks empty, or it is not a text file. Try a .txt, .csv or .md file.`);
      setData(data);
      message.replaceChildren();
      announce(`Now using ${data.name}.`);
    } catch (err) {
      message.replaceChildren(h('p', { class: 'error', role: 'alert' }, err.message));
    } finally {
      busy = false;
    }
  }

  async function useSample(sample) {
    if (busy) return;
    const name = sample.url.split('/').pop();
    if (state.data?.sampleId === sample.id) return;
    if (!(await okToReplace(sample.title))) return;
    busy = true;
    message.replaceChildren(h('p', { class: 'muted' }, statusPill('running', 'Loading'), ` ${sample.title}…`));
    try {
      setData(await loadSample(sample));
      message.replaceChildren();
      announce(`Now using ${name}.`);
    } catch (err) {
      message.replaceChildren(h('div', { class: 'error error-box', role: 'alert' },
        h('span', {}, `${err.message}. Check your internet connection, or pick a file from your computer.`),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => useSample(sample) }, icon('restart'), 'Try again'))));
    } finally {
      busy = false;
    }
  }

  function renderCurrent() {
    clear(current);
    if (!state.data) {
      current.append(h('div', { class: 'file-summary' }, h('span', { class: 'muted' }, 'No text chosen yet.')));
      return;
    }
    const { name, text, truncated } = state.data;
    current.append(h('div', { class: 'file-summary' },
      h('div', { class: 'row spread' }, h('span', {}, 'Using ', h('b', {}, name)), canTrain() ? statusPill('done', 'Ready') : statusPill('error', 'Too short to train on')),
      h('span', { class: 'muted small' }, `${fmtInt(text.length)} characters${truncated ? `, cut to the first ${fmtInt(MAX_CHARS)}` : ''} · stays on this device`)));
  }

  function renderSummary() {
    clear(summary);
    renderCurrent();
    sampleButtons.forEach((b, i) => {
      const on = state.data?.sampleId === SAMPLES[i].id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (!state.data) return;
    const { text, name, truncated } = state.data;
    const tok = state.tok;
    const lines = text.split('\n').length;
    const words = (text.match(/\S+/g) || []).length;
    const roll = (n, label) => rollingStat(counted === state.data ? n : 0, n, (v) => fmtInt(Math.round(v)), label);

    const vocab = h('div', { class: 'vocab' }, tok.chars.map((ch, id) => tipOn(
      h('span', { class: 'tok' }, h('span', {}, showChar(ch)), h('span', { class: 'id' }, id)),
      () => `"${showChar(ch)}" is token ${id}. It appears ${fmtInt(tok.counts[id])} times in your text.`)));
    const counts = h('table', { class: 'data-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Character'), h('th', {}, 'Token id'), h('th', {}, 'Times in your text'))),
      h('tbody', {}, tok.chars.map((ch, id) => h('tr', {}, h('td', { class: 'mono' }, showChar(ch)), h('td', {}, id), h('td', {}, fmtInt(tok.counts[id]))))));

    summary.append(
      section(`Meet your text: ${name}`,
        h('div', { class: 'stats' },
          roll(text.length, 'characters'),
          roll(words, 'words'),
          roll(lines, 'lines')),
        h('div', { class: 'output-label' }, 'The start of your text'),
        h('pre', { class: 'preview', tabindex: '0' }, text.slice(0, 1200)),
        truncated ? note(`This file is very large, so only the first ${fmtInt(MAX_CHARS)} characters are used.`) : null,
        !canTrain() ? h('p', { class: 'error' }, 'This text is too short to learn from. Try a longer file, or one of the samples.') : null),
      section('Your vocabulary',
        h('p', {}, `As in chapter ${chapterNumber('numbers')}, every different character gets a number, but this list is made from your file. Your model's `,
          term('vocabulary'), ` has ${tok.size} tokens, numbered 0 to ${tok.size - 1}. Hover or tap a tile to see how often it appears.`),
        vocab,
        h('details', { class: 'more-detail' }, h('summary', {}, 'Every token and its count, as a table'), h('div', { class: 'table-scroll' }, counts)),
        tok.dropped ? note(`Your text uses many different characters (emoji, other alphabets…). The ${tok.dropped} rarest ones share a single "unknown" token, to keep the model small.`) : null),
      section('This is all the model will ever see',
        h('p', {}, 'Here are the first 160 characters of your file, as numbers:'),
        h('pre', { class: 'preview', tabindex: '0' }, `[${Array.from(state.ids.slice(0, 160)).join(', ')}, …]`),
        h('p', {}, `No letters, no words, no meaning. Just ${fmtInt(state.ids.length)} numbers in a row. Everything your model learns comes from patterns in this list. If you change your text later, the model has to start learning again from scratch.`),
        codeBlock('Show me the code: the tokenizer your model uses', CharTokenizer),
        canTrain() ? partTwoMap() : null),
    );
    counted = state.data;
  }

  // Part 1 ends here: show where Part 2 goes, chapter by chapter.
  function partTwoMap() {
    return note(h('b', {}, 'Part 1 done: your text is now numbers. '),
      'Next, in Part 2, you build your own language model and train it on this text:',
      h('ol', { class: 'roadmap', start: chapterNumber('game') },
        chaptersInPart(2).map((c) => h('li', {}, chapterLink(c.id, c.title), h('span', { class: 'muted' }, ` · ${c.promise}`)))),
      chapterLink('game', 'Start Part 2 →'));
  }

  const types = ACCEPT.split(',').filter((t) => t.startsWith('.')).join(' ');
  root.append(
    bigIdea('A language model learns only from the text it is given: everything it will ever "know" comes from that text.'),
    section('Pick some text',
      lab('Choose the text your model learns from',
        h('div', { class: 'lab-grid inputs-left' },
          h('div', {},
            drop, fileInput,
            h('ul', { class: 'muted small', style: { margin: '10px 0 0', paddingLeft: '18px' } },
              h('li', {}, `Plain text: ${types}`),
              h('li', {}, `50 KB to a few MB trains best; only the first ${fmtInt(MAX_CHARS)} characters are used`),
              h('li', {}, h('b', {}, 'Your file never leaves your computer'), ': nothing is uploaded'))),
          h('div', {},
            h('div', { class: 'output-label' }, 'No file handy? Use a sample'),
            h('div', { class: 'samples' }, sampleButtons))),
        message,
        current)),
    summary,
  );

  renderSummary();
  return on('data', renderSummary);
}
