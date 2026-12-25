// What a benchmark measures, and how. docs/BENCHMARK.md says the same in words: keep the two together.
//
// PROTOCOL changes whenever a figure could come out different for the same computer and model, so that results
// measured in different ways are never taken for comparable. It is kept with every result.
//   1  the same prompt every time. An engine that had just read it didn't read it again, but Ollama still counted
//      its tokens: from the second run in a row on, the reading speed came out several times too high.
//   2  a first line that changes at every run: the whole prompt is always read.
export const PROTOCOL = 2;
export const PROMPT = "Explain in about 150 words how a refrigerator keeps food cold.";
export const SAMPLING = { temperature: 0, seed: 42, maxTokens: 300 };

// The number of a run, 100 to 999. Three digits, because the tokenizers in use cut any number of three digits into the
// same count of tokens (three with Gemma and Qwen, one with Llama), so each run reads exactly as many. A step that also changes the first
// digit each time leaves the engine nothing to reuse after "Run ", and no number comes back within 900 runs.
export const nextRun = (last: number) => 100 + ((last - 100 + 367) % 900);
export const firstRun = (random: () => number = Math.random) => 100 + Math.floor(random() * 900);

export const promptFor = (run: number, prompt = PROMPT) => `Run ${run}.\n${prompt}`;
