import { h, clear, fmtInt } from '../lib/dom.js';
import { bigIdea, section, lab, tryThis, misconception, segmented, term, statusPill, icon } from '../lib/ui.js';
import { llm, chatPrompt, generate, encode } from '../real/llm.js';
import { needsModel } from './13-sampler.js';
import { on } from '../state.js';

export const meta = {
  id: 'chat',
  part: 3,
  title: 'Chat is just text',
  promise: 'See what a chat with a chatbot really looks like to the model.',
  minutes: 4,
};

// Show special tokens like <|im_start|> in orange, so the hidden structure is visible.
export function highlightPrompt(text, { contextText = null } = {}) {
  const out = [];
  const parts = text.split(/(<\|[^|>]+\|>|<\/?think>|<\/?s>)/g);
  for (const part of parts) {
    if (!part) continue;
    if (/^(<\|[^|>]+\|>|<\/?think>|<\/?s>)$/.test(part)) out.push(h('span', { class: 'special' }, part));
    else if (contextText && part.includes(contextText)) {
      const [before, after] = part.split(contextText);
      out.push(before, h('span', { class: 'ctx' }, contextText), after);
    } else out.push(part);
  }
  return out;
}

export function render(root) {
  if (llm.status !== 'ready') {
    const box = needsModel();
    root.append(bigIdea('A chatbot is still a next-token predictor. The conversation is written out as one long text with special markers, and the model simply continues it.'), box);
    const off = on('llm', () => llm.status === 'ready' && window.dispatchEvent(new Event('hashchange')));
    return () => {
      off();
      box.cleanup();
    };
  }

  let useTemplate = true;
  let busy = false;
  const messages = [{ role: 'system', content: 'You are a friendly assistant. Answer in one or two short sentences.' }];
  const systemInput = h('input', { type: 'text', id: 'chat-system', value: messages[0].content, autocomplete: 'off' });
  const userInput = h('input', { type: 'text', id: 'chat-message', value: 'Why is the sky blue?', autocomplete: 'off', 'aria-label': 'Your message' });
  const send = h('button', { type: 'submit', class: 'primary' }, 'Send');
  const chatStatus = h('span');
  const bubbles = h('div', { class: 'chat-log', role: 'log', 'aria-label': 'Conversation' });
  const raw = h('div', { class: 'prompt-view', tabindex: '0', 'aria-label': 'The text the model sees' });
  const tokenLine = h('p', { class: 'muted small' });
  const ROLE = { system: 'System', user: 'You', assistant: 'Assistant' };

  function promptText(list) {
    if (useTemplate) return chatPrompt(list);
    // no template: just the raw text of the last message
    return list[list.length - 1].content;
  }

  const bubble = (role, text, extra = '') => h('div', { class: `chat-bubble ${role}${extra}` }, h('span', { class: 'who' }, ROLE[role]), text);

  function renderBubbles(pending = null) {
    clear(bubbles);
    for (const m of messages) bubbles.append(bubble(m.role, m.content));
    if (pending !== null) bubbles.append(bubble('assistant', pending, ' streaming'));
    bubbles.scrollTop = bubbles.scrollHeight;
  }

  function renderRaw(prompt, generated = '') {
    clear(raw).append(...highlightPrompt(prompt), generated ? h('span', { class: 'gen' }, ...highlightPrompt(generated)) : '');
    raw.scrollTop = raw.scrollHeight;
    const n = encode(prompt + generated).length;
    tokenLine.textContent = `This whole text is ${fmtInt(n)} tokens. ${llm.modelInfo.name} can see at most ${fmtInt(llm.modelInfo.context)}; a longer chat would have to drop its oldest parts.`;
  }

  async function sendMessage() {
    if (busy || !userInput.value.trim()) return;
    busy = true;
    send.disabled = true;
    send.setAttribute('aria-busy', 'true');
    chatStatus.replaceChildren(statusPill('running', 'Writing a reply'));
    messages[0].content = systemInput.value;
    messages.push({ role: 'user', content: userInput.value.trim() });
    userInput.value = '';
    const prompt = promptText(messages);
    renderBubbles('');
    renderRaw(prompt);
    try {
      const result = await generate(prompt, {
        maxNewTokens: useTemplate ? 160 : 60,
        temperature: 0.6,
        onText: (text) => {
          renderBubbles(text);
          renderRaw(prompt, text);
        },
      });
      messages.push({ role: 'assistant', content: result.text });
      renderBubbles();
      renderRaw(prompt, result.raw);
      chatStatus.replaceChildren(statusPill('done', `${llm.modelInfo.name} · ${llm.deviceLabel}`));
    } catch (err) {
      // drop the message that failed, so Send can try it again
      const failed = messages.pop();
      userInput.value = failed.content;
      renderBubbles();
      bubbles.append(h('p', { class: 'error', role: 'alert' }, `Couldn't write a reply: ${err.message}. Press Send to try again.`));
      chatStatus.replaceChildren(statusPill('error', 'Failed'));
    } finally {
      busy = false;
      send.disabled = false;
      send.removeAttribute('aria-busy');
      userInput.placeholder = 'Ask a follow-up…';
      userInput.focus({ preventScroll: true });
    }
  }

  function resetChat() {
    if (busy) return;
    messages.length = 1;
    renderBubbles();
    renderRaw(promptText([...messages, { role: 'user', content: userInput.value || '…' }]));
    chatStatus.replaceChildren(statusPill('idle', `${llm.modelInfo.name} · ${llm.deviceLabel}`));
  }

  // On a narrow screen the two views are tabs; on a wide one they sit side by side.
  const seePane = h('div', {}, h('h3', {}, 'What you see'), bubbles);
  const modelPane = h('div', {}, h('h3', {}, 'What the model sees'), raw,
    h('div', { class: 'key-list', 'aria-label': 'Key' },
      h('span', {}, h('span', { class: 'key special' }), 'special marker tokens'),
      h('span', {}, h('span', { class: 'key gen' }), 'what the model wrote')),
    tokenLine);
  const showPane = (v) => {
    seePane.hidden = v !== 'see';
    modelPane.hidden = v !== 'model';
  };
  showPane('see');
  const tabs = h('div', { class: 'pane-tabs' }, segmented([['see', 'What you see'], ['model', 'What the model sees']], 'see', showPane, { label: 'View' }));

  const form = h('form', { class: 'chat-form', onsubmit: (e) => {
    e.preventDefault();
    sendMessage();
  } }, userInput, send);

  root.append(
    bigIdea('A chatbot is still a next-token predictor. The conversation is written out as one long text with special markers, and the model simply continues it. The "assistant" is a character in that text.'),
    section('Chat, and see what the model really sees',
      lab({ title: 'Chat with the real LLM', status: chatStatus },
        h('div', { class: 'toolbar' },
          segmented([['on', 'With the chat template'], ['off', 'Without (plain text)']], 'on', (v) => {
            useTemplate = v === 'on';
            resetChat();
          }, { label: 'Chat template' }),
          h('button', { type: 'button', onclick: resetChat }, icon('restart'), 'New chat')),
        h('label', { class: 'field-label', for: 'chat-system' }, 'System prompt (instructions the user normally never sees)'),
        systemInput,
        h('label', { class: 'field-label', for: 'chat-message', style: { marginTop: '12px' } }, 'Your message'),
        form,
        h('div', { style: { marginTop: '16px' } }, tabs, h('div', { class: 'chat-panes' }, seePane, modelPane))),
      tryThis('Change the system prompt to "Answer like a pirate" and ask again.', 'Ask a follow-up like "Explain it to a five-year-old" and watch the raw text grow.', 'Turn the template off and type "The best thing about Mondays is".')),
    section('What just happened',
      h('ul', {},
        h('li', {}, 'Your messages were pasted into a fixed format (the chat template) with special tokens marking who is speaking.'),
        h('li', {}, 'The text ends with the marker for "assistant, your turn". The most likely continuation of that is a reply.'),
        h('li', {}, 'The model writes until it predicts its "end of turn" token. That\'s how it knows to stop.'),
        h('li', {}, 'Send a follow-up: the ', h('b', {}, 'entire'), ' conversation is sent again from the start. That\'s its only memory.')),
      h('p', {}, 'The model learned this format in its second round of training, on many example conversations. Switch the template off and send a question: without the markers it doesn\'t answer, it just continues your text like the base model it once was.'),
      misconception('the chatbot remembers you between chats.', 'it has no memory at all. Each reply is computed fresh from the text in front of it. "Memory" features work by pasting saved notes into that text, within the ', term('context', 'context window'), '.'),
      misconception('there is someone in there.', 'the "assistant" is a role in a document. The model is predicting how that role\'s lines would continue, the same way it would continue a story.')),
  );
  resetChat();
  return null;
}
