// What a benchmark result holds beyond the columns of its table: the `details` of a BenchmarkResult, stored as
// JSON. Shared by what measures (lib/benchmark.ts), what shows it, and what exports it. Null on results saved
// before there were modes. A figure an engine doesn't give is null, never zero.
import type { GpuInfo } from "./types";

export type BenchmarkMode = "quick" | "standard" | "extended";
export type PromptKind = "short" | "long";

// One request to the engine.
export type BenchmarkRun = {
  kind: PromptKind;
  number: number; // the number in its first line (see nextRun)
  tokens: number; // generated
  promptTokens: number; // read
  tokensPerSecond: number | null; // generation
  promptPerSecond: number | null; // reading
  firstTokenMs: number | null; // from the request to the first piece of text, measured by Loam; null if not measured
  loadMs: number | null; // null if the engine doesn't say
  totalMs: number;
};

// The middle value of the valid runs, the lowest and the highest, and how many they are.
export type Spread = { median: number; min: number; max: number; count: number };

export type BenchmarkDetails = {
  mode: BenchmarkMode;
  planned: Record<PromptKind, number>; // runs asked for
  runs: BenchmarkRun[]; // the valid ones, in order
  failed: number; // runs that gave an error, or no usable figure
  generation: Spread | null; // short prompt, tok/s
  reading: Spread | null; // short prompt, tok/s
  firstToken: Spread | null; // short prompt, ms, model already loaded
  longGeneration: Spread | null; // long prompt (extended only)
  longReading: Spread | null; // long prompt (extended only): the reading speed to trust
  loadMs: number | null; // the cold start, if the model was unloaded first
  settings: { temperature: number; seed: number; maxTokens: number };
  engine: { name: string; kind: "ollama" | "openai"; version: string | null };
  model: { parameters: string | null; quantization: string | null; contextLength: number | null };
  // The computer, for the user's own history. An export includes it only if the user says so.
  hardware: { chip: string; memoryBytes: number; gpu: GpuInfo | null; platform: string; arch: string } | null;
  loam: string; // version of the app
};
