// Byte Pair Encoding (BPE): how real LLMs build their vocabulary of word pieces.
// Start from single characters, then keep gluing together the pair of
// neighbors that appears most often. Every glued pair becomes a new token.

// Cut text into words first, keeping the space in front of each word
// (" the", " cat", "!"), so a token never spans two words.
const WORDS = / ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+/gu;

export function splitWords(text) {
  return text.match(WORDS) || [];
}

// Replace every "a" followed by "b" with the single piece "ab".
export function mergePair(pieces, a, b) {
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    if (i < pieces.length - 1 && pieces[i] === a && pieces[i + 1] === b) {
      out.push(a + b);
      i++;
    } else {
      out.push(pieces[i]);
    }
  }
  return out;
}

export class BPETrainer {
  constructor(text) {
    // Each different word is stored once, with how many times it appears.
    const counts = new Map();
    for (const w of splitWords(text)) counts.set(w, (counts.get(w) || 0) + 1);
    this.words = [...counts].map(([w, n]) => ({ pieces: [...w], n }));
    this.alphabet = [...new Set(text)].sort(); // the starting vocabulary: every character, ids 0, 1, 2…
    this.chars = this.alphabet.length;
    this.merges = []; // { a, b, count, tokens }
    this.startTokens = this.countTokens();
  }

  // How many tokens the whole text takes right now.
  countTokens() {
    let total = 0;
    for (const { pieces, n } of this.words) total += pieces.length * n;
    return total;
  }

  // One round of BPE: find the most common pair and glue it everywhere.
  step() {
    // 1. Count every pair of neighboring pieces.
    const pairs = new Map();
    for (const { pieces, n } of this.words) {
      for (let i = 0; i < pieces.length - 1; i++) {
        const pair = `${pieces[i]}\u0000${pieces[i + 1]}`;
        pairs.set(pair, (pairs.get(pair) || 0) + n);
      }
    }
    // 2. Pick the most common one (it has to appear at least twice).
    let best = null;
    let bestCount = 1;
    for (const [pair, count] of pairs) {
      if (count > bestCount) {
        best = pair;
        bestCount = count;
      }
    }
    if (!best) return null;
    // 3. Glue it together everywhere. It is now one token.
    const [a, b] = best.split('\u0000');
    for (const word of this.words) word.pieces = mergePair(word.pieces, a, b);
    const merge = { a, b, count: bestCount, tokens: this.countTokens() };
    this.merges.push(merge);
    return merge;
  }
}

// Tokenize new text with the merges learned so far, applied in the order they were learned.
export function bpeEncode(text, merges) {
  const tokens = [];
  for (const word of splitWords(text)) {
    let pieces = [...word];
    for (const { a, b } of merges) {
      if (pieces.length === 1) break;
      pieces = mergePair(pieces, a, b);
    }
    tokens.push(...pieces);
  }
  return tokens;
}
