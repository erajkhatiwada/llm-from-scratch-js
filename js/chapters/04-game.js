import { h, clear, showChar, pct } from '../lib/dom.js';
import { bigIdea, section, lab, needsData, term, note, chapterNumber, announce, statusPill } from '../lib/ui.js';
import { topK } from '../lib/sampling.js';
import { state, on, gptReady, askGPT } from '../state.js';
import { load, save } from '../lib/store.js';

export const meta = {
  id: 'game',
  part: 2,
  title: 'You are a language model',
  promise: 'Play the one game every language model plays: guess what comes next.',
  minutes: 4,
};

const CONTEXT = 48;
// Scores survive leaving and coming back (and reloading), so you can have a rematch later.
const score = load('game-score') || { rounds: 0, you: 0, counting: 0, gpt: 0, gptRounds: 0, dataName: null };

// The models join the scoreboard once you've met them in their own chapters.
const metCounting = () => state.visited.has('counting');
const metGPT = () => state.gpt.status !== 'idle';

export function render(root) {
  if (!state.data) {
    root.append(needsData());
    return null;
  }
  if (score.dataName !== state.data.name) Object.assign(score, { rounds: 0, you: 0, counting: 0, gpt: 0, gptRounds: 0, dataName: state.data.name });

  const textBox = h('div', { class: 'game-text', id: 'game-context' });
  const input = h('input', {
    type: 'text',
    maxlength: 1,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: false,
    placeholder: '?',
    id: 'game-guess',
    'aria-describedby': 'game-context',
  });
  const result = h('div');
  const board = h('div', { class: 'scoreboard', 'aria-label': 'Scoreboard' });
  const scoreStatus = h('span');
  const nextButton = h('button', { class: 'primary', onclick: () => newRound() }, 'Next snippet →');
  const lineBreak = h('button', { type: 'button', onclick: () => guess('\n') }, '↵ Line break');
  let round = null;

  function pickRound() {
    const ids = state.valIds.length > CONTEXT + 10 ? state.valIds : state.ids;
    // pick a spot where the next character is not a line break, so it's guessable
    for (let tries = 0; tries < 50; tries++) {
      const p = CONTEXT + Math.floor(Math.random() * (ids.length - CONTEXT - 1));
      const answer = ids[p];
      if (state.tok.chars[answer] === '\n' && tries < 40) continue;
      return { context: ids.slice(p - CONTEXT, p), answer, done: false };
    }
    return null;
  }

  function newRound(focus = true) {
    round = pickRound();
    clear(result);
    input.value = '';
    input.disabled = false;
    lineBreak.disabled = false;
    clear(textBox).append(state.tok.decode(round.context), h('span', { class: 'blank' }, ' ', h('span', { class: 'visually-hidden' }, '(the next character goes here)')));
    if (focus) input.focus({ preventScroll: true });
  }

  async function guess(ch) {
    if (!round || round.done) return;
    round.done = true;
    input.disabled = true;
    lineBreak.disabled = true;
    const { context, answer } = round;
    const answerCh = state.tok.chars[answer];
    const youRight = ch === answerCh;

    const lastId = context[context.length - 1];
    const countProbs = state.bigram.probs(lastId);
    const [countTop] = topK(countProbs, 1);
    const countRight = countTop[0] === answer;

    let gptProbs = null;
    if (gptReady()) {
      try {
        gptProbs = (await askGPT('predict', { contexts: [Array.from(context)] })).probs[0];
      } catch {
        gptProbs = null;
      }
    }
    const gptTop = gptProbs ? topK(gptProbs, 1)[0] : null;
    const gptRight = gptTop ? gptTop[0] === answer : false;

    score.rounds++;
    if (youRight) score.you++;
    if (countRight) score.counting++;
    if (gptProbs) {
      score.gptRounds++;
      if (gptRight) score.gpt++;
    }
    save('game-score', score);

    clear(textBox).append(state.tok.decode(context),
      h('span', { class: youRight ? 'reveal-ok' : 'reveal-bad' }, answerCh === '\n' ? '↵' : answerCh));

    const verdict = (right) => h('span', { class: `verdict ${right ? 'ok' : 'no'}` }, right ? '✓ Right' : '✗ Wrong');
    const line = (who, right, top, p) => h('li', {}, verdict(right),
      h('span', {}, h('b', {}, who), ' guessed ', h('code', {}, showChar(top)), ` · gave the real answer a ${pct(p)} chance`));

    result.replaceChildren(h('ul', { class: 'verdicts' },
      h('li', {}, verdict(youRight), h('span', {}, h('b', {}, 'You'), ' guessed ', h('code', {}, showChar(ch)), ' · the answer was ', h('code', {}, showChar(answerCh)))),
      metCounting() ? line('Counting model', countRight, state.tok.chars[countTop[0]], countProbs[answer]) : null,
      gptProbs ? line(`Your tiny GPT (step ${state.gpt.step})`, gptRight, state.tok.chars[gptTop[0]], gptProbs[answer]) : null),
    nextButton);
    renderBoard();
    announce(`${youRight ? 'Right' : 'Wrong'}: the answer was ${answerCh === '\n' ? 'a line break' : answerCh === ' ' ? 'a space' : answerCh}. You have ${score.you} of ${score.rounds}.`);
    nextButton.focus();
  }

  function renderBoard() {
    scoreStatus.replaceChildren(statusPill('idle', `You: ${score.you} / ${score.rounds}`));
    clear(board).append(...[
      h('div', { class: 'score you' }, h('b', {}, `${score.you} / ${score.rounds}`), h('span', {}, 'You')),
      metCounting() ? h('div', { class: 'score' }, h('b', {}, `${score.counting} / ${score.rounds}`), h('span', {}, 'Counting model')) : null,
      metGPT() ? h('div', { class: 'score' },
        h('b', {}, score.gptRounds ? `${score.gpt} / ${score.gptRounds}` : '–'),
        h('span', {}, score.gptRounds ? 'Your tiny GPT' : 'Your tiny GPT (joins once it has trained a bit)')) : null,
    ].filter(Boolean));
  }

  input.addEventListener('input', () => {
    if (input.value) guess(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (round?.done) newRound();
      else guess('\n');
    }
  });

  root.append(
    bigIdea('A language model does exactly one thing: it looks at some text and guesses the next ', term('token'),
      `. For the tiny model you'll build, a token is one character. For real LLMs it's a word piece, like the ones you made in chapter ${chapterNumber('tokenizers')}. Before you build one, try being one.`),
    section('Guess the next character',
      lab({ title: 'The next-character game', status: scoreStatus },
        h('p', { class: 'muted small' }, 'A snippet from your text. What character comes next? Spaces and punctuation count.'),
        textBox,
        h('div', { class: 'game-answer' },
          h('label', { for: 'game-guess', class: 'field-label', style: { margin: 0 } }, 'Your guess'),
          input, lineBreak, h('button', { type: 'button', onclick: () => newRound() }, 'Skip')),
        result,
        board)),
    section('What just happened?',
      h('p', {}, 'You used everything you know about language: spelling, grammar, what the text is about. A language model starts with none of that. It learns it all by playing this game millions of times.'),
      h('p', {}, 'A model doesn\'t make one guess. It spreads its bets: a ', term('probability'), ' for every possible next character. A high chance on the real answer means it saw it coming; a low chance means it was ',
        h('b', {}, 'surprised'), '. The average surprise is called the ', term('loss'), '. Every model on this site is scored by it, and lower is better.'),
      note(`Researchers have run this game with people guessing the next word piece: they did worse than even small language models. The models you build join this scoreboard as you go (the counting model after chapter ${chapterNumber('counting')}, your GPT after chapter ${chapterNumber('training')}), so come back for a rematch.`)),
  );

  newRound(false); // the page's heading keeps focus when the chapter opens
  renderBoard();
  return on('gpt-eval', renderBoard);
}
