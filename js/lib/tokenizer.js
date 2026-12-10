// The simplest tokenizer: every character is a token.
// Each different character gets a number (its "token id"), in alphabetical order.

export const UNKNOWN = '�';

export class CharTokenizer {
  constructor(text, maxVocab = 96) {
    const counts = new Map();
    for (const ch of text) counts.set(ch, (counts.get(ch) || 0) + 1);
    let chars = [...counts.keys()];
    this.dropped = 0;
    if (chars.length > maxVocab) {
      // Too many different characters (emoji, other alphabets...): keep the
      // most common ones and map the rest to a single "unknown" token.
      chars.sort((a, b) => counts.get(b) - counts.get(a));
      const kept = chars.slice(0, maxVocab - 1);
      this.dropped = chars.length - kept.length;
      for (const ch of chars.slice(maxVocab - 1)) {
        counts.set(UNKNOWN, (counts.get(UNKNOWN) || 0) + counts.get(ch));
      }
      chars = [...kept, UNKNOWN];
    }
    chars.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    this.chars = chars;
    this.stoi = new Map(chars.map((ch, i) => [ch, i]));
    this.counts = chars.map((ch) => counts.get(ch) || 0);
    this.unknownId = this.stoi.has(UNKNOWN) ? this.stoi.get(UNKNOWN) : -1;
  }

  get size() {
    return this.chars.length;
  }

  encode(text) {
    const ids = [];
    for (const ch of text) {
      const id = this.stoi.get(ch);
      if (id !== undefined) ids.push(id);
      else if (this.unknownId >= 0) ids.push(this.unknownId);
    }
    return Int32Array.from(ids);
  }

  decode(ids) {
    let out = '';
    for (const id of ids) out += this.chars[id];
    return out;
  }
}
