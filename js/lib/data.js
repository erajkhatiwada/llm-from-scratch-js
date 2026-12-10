// Getting text in: the learner's own file, or one of the samples.
// Everything stays in the browser. Nothing is uploaded anywhere.

export const MAX_CHARS = 3_000_000;

export const SAMPLES = [
  {
    id: 'names',
    title: 'Baby names',
    blurb: '32,000 first names, one per line. Learns in under a minute and invents new names. Best first try.',
    url: 'https://raw.githubusercontent.com/karpathy/makemore/master/names.txt',
    credit: 'From Andrej Karpathy\'s makemore (MIT)',
    size: '228 KB',
  },
  {
    id: 'shakespeare',
    title: 'Shakespeare',
    blurb: 'All of Shakespeare\'s plays mashed together. Watch it learn to write like a play.',
    url: 'https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt',
    credit: 'Tiny Shakespeare, from Andrej Karpathy\'s char-rnn (MIT)',
    size: '1.1 MB',
  },
  {
    id: 'cafe',
    title: 'Café handbook',
    blurb: 'A made-up staff handbook. Too small to train a good model, perfect for "chat with your file" in Part 4.',
    url: 'samples/cafe-handbook.md',
    credit: 'Written for this site. Every fact in it is invented.',
    size: '4 KB',
  },
  {
    id: 'pets',
    title: 'Pet adoptions (CSV)',
    blurb: 'A small made-up spreadsheet. See how a model learns the shape of a CSV, then ask questions about the pets.',
    url: 'samples/pets.csv',
    credit: 'Written for this site. Every pet is invented.',
    size: '3 KB',
  },
];

function kindOf(name) {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  if (ext === 'json') return 'json';
  return 'text';
}

function finish(name, raw) {
  let text = raw.replace(/\r\n?/g, '\n');
  const kind = kindOf(name);
  if (kind === 'json') {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // not valid JSON, keep it as plain text
    }
  }
  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS);
  return { name, text, kind, truncated };
}

// The file types the picker offers. Anything that is plain text works.
export const ACCEPT = '.txt,.csv,.tsv,.md,.json,.log,.html,.xml,.js,.py,.srt,text/*';

export async function readFile(file) {
  const raw = await file.text();
  return finish(file.name, raw);
}

export async function loadSample(sample) {
  const res = await fetch(sample.url);
  if (!res.ok) throw new Error(`Could not load ${sample.title} (${res.status})`);
  const raw = await res.text();
  const name = sample.url.split('/').pop();
  return { ...finish(name, raw), sampleId: sample.id };
}

// A small CSV parser that understands "quoted, values".
export function parseCSV(text) {
  const sep = text.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// Turn each CSV row into a sentence-like record, so a language model can read it:
// "name: Biscuit | species: dog | age: 3"
export function csvToRecords(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) return [];
  const [header, ...body] = rows;
  return body.map((r) => header.map((col, i) => `${col.trim()}: ${(r[i] ?? '').trim()}`).join(' | '));
}
