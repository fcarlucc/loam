# How Loam measures speed

The benchmark says how fast a model is **on this computer**. This page says exactly what it does, so that anyone can
repeat it, without Loam too. The code is in [`lib/benchmark.ts`](../lib/benchmark.ts).

## Protocol 2

One request to the engine, with this prompt:

```text
Run 417.
Explain in about 150 words how a refrigerator keeps food cold.
```

and these settings: temperature 0, seed 42, at most 300 generated tokens. Everything else is left as the engine and
the model have it. With Ollama:

```bash
curl http://localhost:11434/api/chat -d '{
  "model": "gemma2:27b",
  "stream": false,
  "messages": [{ "role": "user", "content": "Run 417.\nExplain in about 150 words how a refrigerator keeps food cold." }],
  "options": { "temperature": 0, "seed": 42, "num_predict": 300 }
}'
```

| Figure | How it is worked out from the answer |
| --- | --- |
| Generation, tok/s | `eval_count / eval_duration` |
| Reading, tok/s | `prompt_eval_count / prompt_eval_duration` |
| Load | `load_duration` |
| Total | `total_duration` |

"Measure a cold start" asks the engine to unload the model first.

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

### What to keep in mind

- The prompt is short: reading speed is measured on a few dozen tokens, and says little about long documents.
- It is one run. The same computer can be half as fast when something else is using it.
- Which number a run had can change a word of the answer, and so how many tokens it has; the speed is per token.

## Earlier results

**Protocol 1**, up to version 0.1, had the same prompt and settings without the first line. Its generation speed, load
and total are right. Its **reading speed is too high** in every run that came right after another of the same model.
Those results are kept, and marked with an asterisk where they are shown.
