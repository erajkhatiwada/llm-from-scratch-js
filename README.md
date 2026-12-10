# LLM from scratch, in your browser

> Learn how LLMs work by building one in your browser: turn text into numbers, train a tiny GPT from scratch, then chat with your own file through a real LLM. No installs.

**Try it:** https://erajkhatiwada.github.io/llm-from-scratch-js/

A hands-on site that teaches how large language models work by building one.
Pick a text file, train a tiny GPT on it, written from scratch in plain JavaScript, and watch it learn.
Then run a real open LLM in the browser and chat with your file.

Everything runs on the visitor's own device. There is no server, and the chosen file never leaves the browser.
Progress is saved in the browser (IndexedDB), so a reload picks up where you left off: the chosen text, the trained GPT, and each chapter's progress. "Start fresh" in the sidebar clears it.
The site opens on an overview of all chapters. It follows your system's light or dark setting by default, and the other theme is one click away in the header. On chapter pages, the Width menu next to it sets how wide the page is: Narrow, Standard (the default) or Wide.

## The 16 chapters

The chapters follow the order a beginner needs: first how text becomes numbers, then a model that predicts the next token, then a real LLM. Each chapter adds one idea, and nothing is used before it is explained.

**Part 1: Text becomes numbers** (works right away, no setup)

1. **Characters become numbers**: type anything and turn it into numbers by hand with a 32-character vocabulary, then turn numbers back into text.
2. **How tokenizers work**: characters versus words, then build a BPE tokenizer yourself one merge at a time, and try a real LLM's tokenizer (why "strawberry" is hard).
3. **Your text, as numbers**: pick a file or a sample and see it as the list of numbers the model will learn from.

**Part 2: Build a tiny GPT** (trains on your file, from scratch, in plain JavaScript)

4. **You are a language model**: guess the next character of your own text. The models join the scoreboard as you build them.
5. **The counting model**: a bigram table as a heatmap, dice-roll sampling, temperature, and loss as "surprise".
6. **How learning works**: gradient descent rediscovers the counting table, with the gradient made visible.
7. **Attention: looking further back**: why one character of context fails, and attention as a learned average.
8. **The whole machine**: build the GPT's architecture block by block (or see it whole), then choose its size with knobs.
9. **Training your GPT**: press Start and watch training and validation loss fall past the baselines, with samples at each checkpoint, and overfitting.
10. **Look inside your GPT**: next-character predictions, every attention head, a surprise map, and a 2D map of learned character embeddings.
11. **Let it write**: generation shaded by confidence, branching from any character, and a detector for text copied from your file.

**Part 3: A real LLM in your browser** (via [Transformers.js](https://github.com/huggingface/transformers.js))

12. **Meet a real LLM**: download SmolLM2-135M or Qwen3-0.6B and compare it with your model.
13. **You are the sampler**: see the probabilities over the whole vocabulary and pick each next token yourself.
14. **Chat is just text**: the raw chat template, special tokens, and why the model has no memory.

**Part 4: Chat with your file** (RAG)

15. **Chunks and embeddings**: sentence similarity, chunking, and a map of your file's chunks.
16. **Ask your file**: retrieval, the exact prompt, and answers with and without your file, side by side.

## Run it locally

It's a static site with no build step. Serve the folder with any static server:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` straight from disk won't work, because browsers block module scripts and workers from `file://` URLs.

## Browser support

- **Parts 1 and 2:** work in any modern browser, including phones. Chapter 2 downloads a 2 MB tokenizer when you ask for it.
- **Parts 3 and 4:** fastest with WebGPU (recent Chrome, Edge or Safari). Without it, the models run on the CPU more slowly.
- **Model choice:** Qwen3 0.6B is about 360 MB with WebGPU and about 620 MB without. It answers questions about your file far better than SmolLM2-135M.

## How the code is organized

```
index.html, css/style.css
js/app.js              header, sidebar (course progress, workspace, Start fresh), mobile drawer, routing, light/dark switch
js/activity.js         the Activity button in the header: training, model downloads and indexing while you read elsewhere
js/width.js            the Width menu in the header: how wide chapter pages are
js/overview.js         the overview page: a preview of the pipeline, where you are, and the learning path by part
js/state.js            shared state: your text, tokenizer, counting model, training worker
js/gpt/model.js        the GPT: forward and backward for every layer, Adam (plain JS)
js/gpt/worker.js       training loop in a Web Worker; also answers inspect/generate requests
js/gpt/client.js       promise wrapper around the worker
js/lib/                tokenizers (character and BPE), bigram, table learner, sampling, PCA, charts, DOM helpers
js/lib/ui.js           shared page parts: sections, labs, status pills, metrics, confirmations, glossary, announcements
js/lib/store.js        saves progress in the browser, so a reload picks up where you left off
js/real/llm.js         Transformers.js: load models, next-token logits, chat template, generation
js/real/rag.js         embeddings, chunking, similarity search
js/chapters/NN-*.js    one file per chapter
samples/               small made-up sample files (café handbook, pet CSV)
tests/gradcheck.mjs    checks every gradient against a numerical estimate
```

Every "Show me the code" box on the site shows the real source of the function that just ran.

## Tests

```bash
node tests/gradcheck.mjs
```

The test compares the analytic gradients of every parameter group in `js/gpt/model.js` against finite differences.

## Credits

- **The GPT implementation** follows the structure of Andrej Karpathy's [llm.c](https://github.com/karpathy/llm.c).
- **The course progression** (counting, then learning, then attention) follows his [Zero to Hero](https://karpathy.ai/zero-to-hero.html) course.
- **Sample datasets:**
  - Baby names: [makemore](https://github.com/karpathy/makemore), MIT
  - Tiny Shakespeare: [char-rnn](https://github.com/karpathy/char-rnn), MIT
  - Both are fetched from GitHub when chosen.
- **Real models:**
  - [SmolLM2-135M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct)
  - [Qwen3-0.6B](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX-OPT)
  - [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2)
- **Runtime:** everything runs with [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2.
