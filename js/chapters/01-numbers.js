import { h, clear, showChar, fmtInt, codeBlock, chipColor } from '../lib/dom.js';
import { bigIdea, section, lab, term, tryThis, misconception, note, chapterLink } from '../lib/ui.js';
import { flyFrom, pop } from '../lib/motion.js';

export const meta = {
  id: 'numbers',
  part: 1,
  title: 'Characters become numbers',
  promise: 'Turn text into numbers by hand: the very first step of every LLM.',
  minutes: 3,
};

// A tiny vocabulary, written by hand: a space, the 26 lowercase letters, and a little punctuation.
export const VOCAB = [' ', ...'abcdefghijklmnopqrstuvwxyz', '.', ',', '!', '?', '\''];

// Text to numbers: each character becomes its position in the list (-1 if it isn't in the list).
export function encode(text) {
  return [...text].map((ch) => VOCAB.indexOf(ch));
}

// Numbers to text: look each number up in the list.
function decode(ids) {
  return ids.map((id) => VOCAB[id] ?? '?').join('');
}

// One column per character: its chip on top, its number straight underneath.
// A character outside the list says so in words, not only in color.
const encoded = (ch, id) =>
  h('span', { class: 'enc' },
    h('span', { class: `tok${id < 0 ? ' special' : ''}`, style: { background: chipColor(ch) } }, showChar(ch)),
    id < 0
      ? h('span', { class: 'enc-id missing' }, 'no id')
      : h('span', { class: 'enc-id' }, id));

export function render(root) {
  // ---- encode: text to numbers
  const vocabTiles = VOCAB.map((ch, id) => h('span', { class: 'tok' }, h('span', {}, showChar(ch)), h('span', { class: 'id' }, id)));
  const input = h('input', { type: 'text', id: 'encode-input', value: 'hello world', maxlength: 80, autocomplete: 'off', spellcheck: false });
  const chips = h('div', { class: 'enc-table', 'aria-live': 'polite' });
  const missingNote = h('p', { class: 'small', role: 'status' });

  // ---- decode: numbers back to text
  const numbersInput = h('input', { type: 'text', id: 'decode-input', class: 'mono', autocomplete: 'off', spellcheck: false });
  const decoded = h('p', { class: 'decoded', 'aria-live': 'polite' });

  // ---- Unicode, next to this lesson's ids
  const unicode = h('div', { class: 'table-scroll' });

  // ---- length
  const lengthLine = h('p');

  let previous = null; // the text before this keystroke, to animate only what changed
  function update() {
    const text = input.value;
    const ids = encode(text);
    const chars = [...text];
    vocabTiles.forEach((t) => t.classList.remove('hl'));
    const chipEls = chars.map((ch, i) => encoded(ch, ids[i]));
    clear(chips).append(...chipEls);
    if (!chars.length) chips.append(h('span', { class: 'muted small' }, 'Type something above.'));
    ids.forEach((id) => id >= 0 && vocabTiles[id].classList.add('hl'));

    // Each chip flies out of its slot in the list: that lookup *is* the encoding.
    const from = (i) => (ids[i] >= 0 ? vocabTiles[ids[i]] : input);
    if (previous === null) {
      chipEls.forEach((el, i) => flyFrom(from(i), el, { delay: 250 + i * 80 }));
    } else if (chars.length === previous.length + 1 && text.startsWith(previous.join(''))) {
      const i = chars.length - 1;
      pop(from(i));
      flyFrom(from(i), chipEls[i]);
    }
    previous = chars;
    const known = ids.filter((id) => id >= 0);
    const missing = [...new Set([...text].filter((ch, i) => ids[i] < 0))];
    missingNote.textContent = missing.length
      ? `${missing.map((ch) => `"${showChar(ch)}"`).join(' ')} ${missing.length === 1 ? 'is' : 'are'} outside this toy vocabulary (it only has lowercase letters, a space and . , ! ? '), so ${missing.length === 1 ? 'it has' : 'they have'} no id. A model using this list could never read or write ${missing.length === 1 ? 'it' : 'them'}.`
      : 'Every character you typed is in the vocabulary.';
    numbersInput.value = known.join(' ');
    updateDecoded();
    renderUnicode(chars, ids);
    lengthLine.textContent = `"${text}" took ${known.length} number${known.length === 1 ? '' : 's'}, one per character. A whole novel would take about half a million. That's a lot for a model to read, and one letter on its own means very little.`;
  }

  function updateDecoded() {
    const ids = numbersInput.value.split(/[^0-9]+/).filter(Boolean).map(Number);
    clear(decoded).append(...ids.map((id) => (VOCAB[id] === undefined
      ? h('span', { class: 'unknown', title: `${id} is not in the list` }, '?', h('span', { class: 'visually-hidden' }, ` (${id} is not in the list)`))
      : VOCAB[id])));
    if (!ids.length) decoded.append(h('span', { class: 'muted small' }, 'Type some numbers above.'));
  }

  // Three rows: the character, its id in this lesson's list, its Unicode code point.
  function renderUnicode(chars, ids) {
    const shown = chars.slice(0, 24);
    const cell = (v, head = false) => h(head ? 'th' : 'td', { scope: head ? 'row' : undefined }, v);
    clear(unicode).append(h('table', { class: 'data-table unicode-table' },
      h('tbody', {},
        h('tr', {}, cell('Character', true), shown.map((ch) => cell(h('span', { class: 'mono' }, showChar(ch))))),
        h('tr', {}, cell('Vocabulary id (this lesson)', true), shown.map((ch, i) => cell(ids[i] < 0 ? '–' : ids[i]))),
        h('tr', {}, cell('Unicode code point', true), shown.map((ch) => cell(fmtInt(ch.codePointAt(0))))))));
    if (chars.length > shown.length) unicode.append(h('p', { class: 'muted small' }, `Showing the first ${shown.length} characters.`));
  }

  input.addEventListener('input', update);
  numbersInput.addEventListener('input', updateDecoded);

  root.append(
    h('p', { class: 'lead' },
      'This course shows how large language models (LLMs), like the ones behind ChatGPT and Claude, work. ',
      'You\'ll build a tiny one yourself, one small step at a time, right in your browser. No math or coding needed.'),
    bigIdea('Computers can only calculate with numbers, so before a language model can do anything with text, the text has to become numbers. Let\'s do it by hand.'),
    section('Give every character a number',
      h('p', {}, 'Below is a list of characters. Each gets a number: its position in the list. A space is 0, "a" is 1, "b" is 2, and so on. This list is the ', term('vocabulary'), ', and each item in it is a ', term('token'), '. Hover, tap or focus a dotted word to see what it means.'),
      lab('Encode: text → numbers',
        h('label', { class: 'field-label', for: 'encode-input' }, 'Type anything'),
        input,
        h('div', { class: 'output-label' }, 'Each character, and its id in the vocabulary'),
        chips,
        missingNote,
        h('div', { class: 'output-label' }, `The vocabulary: ${VOCAB.length} characters, ids 0 to ${VOCAB.length - 1} (highlighted: used above)`),
        h('div', { class: 'vocab' }, vocabTiles),
        tryThis(
          'Type "Hello". The capital H isn\'t in the list, so it has no id.',
          'Type the same word twice. The same text always gives the same numbers.',
        )),
      misconception('a language model reads words the way you do.', 'it never receives or reads words. It only gets numbers like the ones above. It doesn\'t even know that 1 means "a". Everything it learns about language comes from patterns in those numbers.')),
    section('And back again',
      h('p', {}, 'A model writes in numbers too, and the same list turns them back into text. This is the other half of the experiment above: the box starts with the numbers you just encoded.'),
      lab('Decode: numbers → text',
        h('label', { class: 'field-label', for: 'decode-input' }, 'Numbers, separated by spaces'),
        numbersInput,
        h('div', { class: 'output-label' }, 'What they spell'),
        decoded,
        h('p', { class: 'muted small', style: { marginTop: '8px' } }, 'Try "8 9 0 20 8 5 18 5". A number that isn\'t in the list shows up as an underlined "?".')),
      codeBlock('Show me the code: text to numbers and back',
        `const VOCAB = [' ', ...'abcdefghijklmnopqrstuvwxyz', '.', ',', '!', '?', '\\''];`, encode, decode)),
    section('Your computer already does this',
      h('p', {}, 'Every character on your computer is stored as a number too, using a standard called Unicode. Here is what you typed, with both numbers side by side:'),
      unicode,
      h('p', { style: { marginTop: '12px' } }, 'Unicode has nearly 160,000 characters: every alphabet, symbol and emoji. That\'s far too many for a small model, so it uses its own short list, made from the text it learns from, like the 32-character list above.')),
    section('One number per character makes long lists',
      lengthLine,
      h('p', {}, 'Real LLMs use bigger pieces than single characters: whole words and parts of words. The program that cuts text into pieces and numbers them is called a tokenizer.'),
      note(h('b', {}, 'Coming up: '), 'how a tokenizer works, then picking the text your model will learn from. ',
        chapterLink('tokenizers', 'Next: how tokenizers work →'))),
  );
  update();
  return null;
}
