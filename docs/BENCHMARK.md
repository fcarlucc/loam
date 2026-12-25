# How Loam measures speed

The benchmark says how fast a model is **on this computer**. This page says exactly what it does, so that anyone can
repeat it, without Loam too. The code is in [`lib/benchmark.ts`](../lib/benchmark.ts).

## Protocol 2

Each run is one request to the engine, with this prompt:

```text
Run 417.
Explain in about 150 words how a refrigerator keeps food cold.
```

and these settings: temperature 0, seed 42, at most 300 generated tokens. Everything else is left as the engine and
the model have it. With Ollama:

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "gemma2:27b",
  "stream": true,
  "messages": [{ "role": "user", "content": "Run 417.\nExplain in about 150 words how a refrigerator keeps food cold." }],
  "options": { "temperature": 0, "seed": 42, "num_predict": 300 }
}'
```

The figures are in the last line of the answer. Loam reads it as a stream only to time the first piece of text.

| Figure | How it is worked out from the answer |
| --- | --- |
| Generation, tok/s | `eval_count / eval_duration` |
| Reading, tok/s | `(prompt_eval_count - prompt_eval_cached_count) / prompt_eval_duration` |
| Load | `load_duration` |
| Total | `total_duration` |
| First token | the time from sending the request to the first piece of text, reasoning included, on Loam's own clock |

llama.cpp says its speeds too (`timings`). Other OpenAI-compatible servers only count the tokens: generation is then timed
by Loam, from the first piece of text to the end, and reading and load are shown as "—". A figure that an engine doesn't
give is never guessed, and a run without a token count is a failed one.

"Measure a cold start" asks the engine to unload the model once, before the first run. Loading, reading and generation are
separate figures. A run that loaded the model (the cold one, or any that reports more than 500 ms of loading) doesn't
count for the first token, which would be mostly the load. When an engine doesn't say how long it loaded, the first
run is left out in the same way, so a quick benchmark of it has no first token.

### Modes

| Mode | Short runs | Long runs |
| --- | --- | --- |
| Quick | 1 | 0 |
| Standard | 5 | 0 |
| Extended | 5 | 3 |

A quick benchmark is exactly one run. The others repeat it, one run after the other, and show the **median** (the middle value, or
the mean of the two in the middle), with the lowest, the highest and how many runs were valid. One slow run
moves a mean, and doesn't move a median.

If the highest and the lowest generation speed are more than 20% of the median apart, over three runs or more, Loam says
that the computer was probably busy, and that it is worth running again.

A run that fails is counted, and the others go on: the result says "4 of 5 runs". After two failures in a row the
benchmark ends; what was measured is kept if at least one short run was valid. Stopping it saves nothing.

If Loam is set to unload models right after each reply, that applies from the last run: between runs the model stays in memory.

### The long prompt

The extended mode also reads a text of about 1,300 tokens, then answers "Summarize the text above in about 150 words."
The text is in [`lib/benchmark-long.ts`](../lib/benchmark-long.ts), and has the same changing first line and the same settings.
Its reading speed is the one to trust for documents and long chats. It is kept apart from the short one, and so is its
generation speed, which goes down as the context fills.

It fits in a context of 4,096 tokens with its answer. An engine set to a smaller context may cut it, or refuse it.

### How to repeat it

1. Close what uses the processor or the graphics card, and plug a laptop in.
2. Run it in the same mode, with the same model and quantization, and the same version of the engine: they are saved with each result.
3. Compare the medians, and only between results of the same protocol. A difference smaller than the range between the lowest and
   the highest says nothing.

### Why the first line changes

An engine keeps the last prompt it has read, and when the next one starts the same way it reads only what is
different. Ollama still counts all the tokens, though: the second run of the same prompt looks several times faster at
reading, while nothing was read. With `gemma2:27b`, 24 tokens took about 1,000 ms to read the first time and about 450 ms,
all of it overhead, when asked again.

The cache can't be turned off from outside, so each run starts with a line that no recent run had: `Run`, and a number
from 100 to 999. It is a number of three digits, and not a random code, so that **every run reads the same count of
tokens**: 31 with `gemma2:27b` and 35 with `qwen3.8:27b`, whatever the number (a random code of eight characters took 35
to 36 and 38 to 40). The next number is the last one plus 367, going round: its first digit always changes, so nothing
after `Run` can be reused.

Some models have a text of their own that goes before the message: with `llama3.2:3b` it is 22 of the 43 tokens of the
short prompt. It is the same in every request, so the engine does reuse it, and no change to the message can prevent
that. Recent versions of Ollama say how many tokens were reused (`prompt_eval_cached_count`), and Loam leaves them out of the
reading speed. An older version doesn't say it, and there the reading speed of such a model on the short prompt is too high.

### What to keep in mind

- The short prompt is a few dozen tokens: its reading speed says little about long documents. The extended mode is for that.
- Quick is one run. The same computer can be half as fast when something else is using it.
- Which number a run had can change a word of the answer, and so how many tokens it has; the speed is per token.

## Sharing a result

**Share…** on the Benchmark tab makes a card of the latest results: a picture (PNG), JSON or Markdown. It is made in the
page and saved where you choose; Loam sends it nowhere. It holds up to five models with their size and quantization, the
engine and its version, the figures, the mode, the protocol, the day and Loam's version. The computer's chip, memory and graphics card are added only if you tick the box. User name, host
name, file paths and chats never are.

## Earlier results

**Protocol 1**, up to version 0.1, had the same prompt and settings without the first line. Its generation speed, load
and total are right. Its **reading speed is too high** in every run that came right after another of the same model.
Those results are kept, and marked with an asterisk where they are shown.
