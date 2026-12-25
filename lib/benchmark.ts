import type { BenchmarkMode, BenchmarkRun, PromptKind, Spread } from "./benchmark-types";
import type { BenchmarkResult } from "./types";

// What a benchmark measures, and how. docs/BENCHMARK.md says the same in words: keep the two together.
//
// PROTOCOL changes whenever a figure could come out different for the same computer and model, so that results
// measured in different ways are never taken for comparable. It is kept with every result.
//   1  the same prompt every time. An engine that had just read it didn't read it again, but Ollama still counted
//      its tokens: from the second run in a row on, the reading speed came out several times too high.
//   2  a first line that changes at every run: the whole prompt is always read. What a model's own template puts before
//      it may still be reused, and isn't counted in the reading speed, where the engine says how much it was.
export const PROTOCOL = 2;
export const PROMPT = "Explain in about 150 words how a refrigerator keeps food cold.";
export const SAMPLING = { temperature: 0, seed: 42, maxTokens: 300 };

// The number of a run, 100 to 999. Three digits, because the tokenizers in use cut any number of three digits into the
// same count of tokens (three with Gemma and Qwen, one with Llama), so each run reads exactly as many. A step that also changes the first
// digit each time leaves the engine nothing to reuse after "Run ", and no number comes back within 900 runs.
export const nextRun = (last: number) => 100 + ((last - 100 + 367) % 900);
export const firstRun = (random: () => number = Math.random) => 100 + Math.floor(random() * 900);

export const promptFor = (run: number, prompt = PROMPT) => `Run ${run}.\n${prompt}`;

// How many times a model is measured. Every run is the same protocol: a quick benchmark is one run of the short
// prompt, the others repeat it and show the middle value. The long prompt (lib/benchmark-long.ts) is for the reading speed.
export const MODES: Record<BenchmarkMode, { label: string; hint: string; short: number; long: number }> = {
  quick: { label: "Quick", hint: "One run. A first idea of the speed.", short: 1, long: 0 },
  standard: { label: "Standard", hint: "Five runs. Shows the middle value and how much the speed varies.", short: 5, long: 0 },
  extended: { label: "Extended", hint: "Five runs, then three with a long text to measure reading. Takes the longest.", short: 5, long: 3 },
};
export const isBenchmarkMode = (v: unknown): v is BenchmarkMode => typeof v === "string" && Object.hasOwn(MODES, v);
export const planOf = (mode: BenchmarkMode): PromptKind[] => [
  ...Array<PromptKind>(MODES[mode].short).fill("short"),
  ...Array<PromptKind>(MODES[mode].long).fill("long"),
];

// What POST /api/benchmark streams, one JSON object per line. `done` counts the runs finished, failed ones included.
export type BenchmarkEvent =
  | { type: "progress"; done: number; total: number; kind: PromptKind; phase: "unloading" | "running" }
  | { type: "run"; run: BenchmarkRun }
  | { type: "done"; result: Omit<BenchmarkResult, "id" | "createdAt">; warning?: string } // saved; `warning` if it stopped early
  | { type: "error"; message: string }; // nothing was saved

const round1 = (n: number) => Math.round(n * 10) / 10;

// The figures an engine didn't give are left out, not counted as zero.
export function spread(values: (number | null)[]): Spread | null {
  const known = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (!known.length) return null;
  const middle = known.length >> 1;
  const median = known.length % 2 ? known[middle] : (known[middle - 1] + known[middle]) / 2;
  return { median: round1(median), min: known[0], max: known[known.length - 1], count: known.length };
}

// Runs this far apart were measured while the computer was doing something else too. Two are too few to tell.
export const MAX_VARIATION = 0.2;
export const isUnsteady = (s: Spread | null) => s !== null && s.count >= 3 && s.median > 0 && (s.max - s.min) / s.median > MAX_VARIATION;

// Ollama reports some load time even for a model in memory (tens of milliseconds): above this, it did load it.
const LOADED_MS = 500;

// The figures of a benchmark, from its valid runs in order. `coldRun` is the number of the run that came right after the
// model was unloaded, null if there was none (or it failed).
export function figuresOf(runs: BenchmarkRun[], coldRun: number | null) {
  const short = runs.filter((r) => r.kind === "short");
  const long = runs.filter((r) => r.kind === "long");
  // The first text of a run that loaded the model comes after the load, which is another figure. An engine that doesn't
  // say how long it loaded may have done it in the first run.
  const loaded = short.filter((r) => r.number !== coldRun && (r.loadMs === null ? r !== runs[0] : r.loadMs <= LOADED_MS));
  return {
    generation: spread(short.map((r) => r.tokensPerSecond)),
    reading: spread(short.map((r) => r.promptPerSecond)),
    firstToken: spread(loaded.map((r) => r.firstTokenMs)),
    longGeneration: spread(long.map((r) => r.tokensPerSecond)),
    longReading: spread(long.map((r) => r.promptPerSecond)),
    loadMs: runs.find((r) => r.number === coldRun)?.loadMs ?? null,
  };
}

// The columns of a result: the medians of the short runs. They can't be empty, so a figure the engine didn't give is 0
// there, and null in the details.
export function headlineOf(runs: BenchmarkRun[], coldRun: number | null) {
  const short = runs.filter((r) => r.kind === "short");
  const { generation, reading, loadMs } = figuresOf(runs, coldRun);
  const whole = (values: (number | null)[]) => Math.round(spread(values)?.median ?? 0);
  return {
    tokens: whole(short.map((r) => r.tokens)),
    tokensPerSecond: generation?.median ?? 0,
    promptPerSecond: reading?.median ?? 0,
    loadMs: loadMs ?? whole(short.map((r) => r.loadMs)),
    totalMs: whole(short.map((r) => r.totalMs)),
  };
}
