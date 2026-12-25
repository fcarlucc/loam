import packageJson from "../package.json";
import { type BenchmarkEvent, figuresOf, firstRun, headlineOf, nextRun, planOf, PROMPT, promptFor, PROTOCOL, SAMPLING } from "./benchmark";
import { LONG_PROMPT } from "./benchmark-long";
import type { BenchmarkDetails, BenchmarkMode, BenchmarkRun, PromptKind } from "./benchmark-types";
import { addBenchmark, getKeepAlive } from "./db";
import { type Engine, EngineError } from "./engines";
import { systemInfo } from "./system";
import type { BenchmarkResult } from "./types";

// Runs a benchmark on an engine and saves its result. What is measured, and how, is in lib/benchmark.ts.

// The number of the last run, kept across requests: the next one must differ from it (see lib/benchmark.ts).
let last = firstRun();

type Measured = { run: BenchmarkRun; contextLength: number | null };

// One request, streamed so that the wait for the first piece of text can be timed.
async function measure(engine: Engine, model: string, kind: PromptKind, number: number, keepAlive: number, signal: AbortSignal): Promise<Measured> {
  const start = performance.now();
  let firstTokenMs: number | null = null;
  try {
    const events = await engine.chat({
      model,
      messages: [{ role: "user", content: promptFor(number, kind === "long" ? LONG_PROMPT : PROMPT) }],
      ...SAMPLING,
      keepAlive,
      signal, // stop button: the engine stops too
    });
    for await (const event of events) {
      if (event.type !== "done") {
        firstTokenMs ??= Math.round(performance.now() - start);
        continue;
      }
      const { stats, timings } = event;
      if (!stats || !(stats.tokens > 0) || !(stats.tokensPerSecond > 0)) break;
      return {
        run: {
          kind,
          number,
          tokens: stats.tokens,
          promptTokens: stats.promptTokens,
          tokensPerSecond: stats.tokensPerSecond,
          promptPerSecond: timings?.promptPerSecond ?? null,
          firstTokenMs,
          loadMs: timings?.loadMs ?? null,
          totalMs: stats.totalMs,
        },
        contextLength: stats.contextSize ?? null,
      };
    }
  } catch (e) {
    // A reply cut halfway is an ordinary error: here it is the engine that failed, whatever the reason.
    throw e instanceof EngineError ? e : new EngineError(e instanceof Error ? e.message : "The reply was interrupted.");
  }
  throw new EngineError(`${engine.config.name} gave no figures for this reply, so its speed can't be measured.`);
}

// What the figures were measured on. Asked for after the runs, not to disturb them, and never a reason to lose them.
async function surroundings(engine: Engine, model: string): Promise<Pick<BenchmarkDetails, "engine" | "model" | "hardware">> {
  const [status, info, system] = await Promise.all([
    engine.status().catch(() => null),
    engine.modelInfo(model).catch(() => null),
    systemInfo().catch(() => null),
  ]);
  return {
    engine: { name: engine.config.name, kind: engine.config.kind, version: status?.version ?? null },
    model: { parameters: info?.parameterSize ?? null, quantization: info?.quantization ?? null, contextLength: null },
    hardware: system && { chip: system.chip ?? "Unknown chip", memoryBytes: system.memoryBytes, gpu: system.gpu, platform: system.platform, arch: system.arch },
  };
}

export type BenchmarkRequest = {
  engine: Engine;
  model: string;
  mode: BenchmarkMode;
  cold: boolean; // unload the model before the first run, where the engine can
  signal: AbortSignal;
  onEvent?: (event: BenchmarkEvent) => void;
};

// Throws an EngineError, with nothing saved, when stopped or when no run of the short prompt worked. A `warning` says
// that it gave up before the end, with enough to save.
export async function runBenchmark({ engine, model, mode, cold, signal, onEvent }: BenchmarkRequest) {
  const plan = planOf(mode);
  const coldStart = cold && !!engine.unload;
  const keepAlive = getKeepAlive();
  const runs: BenchmarkRun[] = [];
  let contextLength: number | null = null;
  let coldRun: number | null = null;
  let failed = 0;
  let failure: EngineError | null = null; // of the last run, if it failed
  let warning: string | undefined;

  if (coldStart) {
    onEvent?.({ type: "progress", done: 0, total: plan.length, kind: plan[0], phase: "unloading" });
    await engine.unload!(model, signal);
  }
  for (const [i, kind] of plan.entries()) {
    onEvent?.({ type: "progress", done: i, total: plan.length, kind, phase: "running" });
    last = nextRun(last);
    // "Unload right after each reply" would make every run load the model again: it applies from the last one.
    const keep = keepAlive === 0 && i < plan.length - 1 ? 60 : keepAlive;
    try {
      const measured = await measure(engine, model, kind, last, keep, signal);
      if (coldStart && i === 0) coldRun = last;
      contextLength = measured.contextLength ?? contextLength;
      runs.push(measured.run);
      failure = null;
      onEvent?.({ type: "run", run: measured.run });
    } catch (e) {
      if (signal.aborted) throw e;
      failed++;
      const again = failure !== null;
      failure = e as EngineError;
      // Two in a row: the next ones would most likely fail too.
      if (again) {
        if (i < plan.length - 1) warning = `Stopped early after two failed runs: ${failure.message}`;
        break;
      }
    }
  }
  if (!runs.some((r) => r.kind === "short")) throw failure ?? new EngineError("No run could be measured.");

  const around = await surroundings(engine, model);
  if (signal.aborted) throw new EngineError("Stopped", 499);
  const { temperature, seed, maxTokens } = SAMPLING;
  const details: BenchmarkDetails = {
    mode,
    planned: { short: plan.filter((k) => k === "short").length, long: plan.filter((k) => k === "long").length },
    runs,
    failed,
    ...figuresOf(runs, coldRun),
    settings: { temperature, seed, maxTokens },
    ...around,
    model: { ...around.model, contextLength },
    loam: packageJson.version,
  };
  const result: Omit<BenchmarkResult, "id" | "createdAt"> = {
    protocol: PROTOCOL,
    details,
    engine: engine.config.id,
    model,
    cold: coldRun !== null,
    ...headlineOf(runs, coldRun),
  };
  addBenchmark(result);
  return { result, warning };
}
