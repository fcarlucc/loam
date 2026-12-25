import { type BenchmarkEvent, isBenchmarkMode, PROMPT, PROTOCOL } from "@/lib/benchmark";
import { runBenchmark } from "@/lib/benchmark-run";
import { isModelId } from "@/lib/catalog";
import { clearBenchmarks, listBenchmarks } from "@/lib/db";
import { acceptsModel, engineFailure, resolveEngine } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";

export async function GET() {
  return Response.json({ results: listBenchmarks(), prompt: PROMPT, protocol: PROTOCOL });
}

// Runs the benchmark for one model; `cold` unloads it first so the load time is measured too (where the
// engine can unload models). With a `mode` the answer is a stream of BenchmarkEvents, as NDJSON; without one it is a
// quick benchmark, answered with its result alone.
export async function POST(request: Request) {
  const { engine: engineId, model, cold, mode } = await readJson(request);
  if (typeof model !== "string" || !isModelId(model)) return jsonError("Invalid model name", 400);
  if (mode !== undefined && !isBenchmarkMode(mode)) return jsonError("Invalid mode", 400);
  const engine = resolveEngine(engineId);
  if (engine instanceof Response) return engine;
  if (!acceptsModel(engine, model)) return jsonError("Invalid model name", 400);
  const wanted = { engine, model, cold: cold === true };

  if (mode === undefined) {
    try {
      const { result } = await runBenchmark({ ...wanted, mode: "quick", signal: request.signal });
      return Response.json({ result });
    } catch (e) {
      if (request.signal.aborted) return jsonError("Stopped", 499);
      return engineFailure(e);
    }
  }

  // Leaving the page or pressing Stop shows up as either of the two: both stop the engine.
  const left = new AbortController();
  const signal = AbortSignal.any([request.signal, left.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: BenchmarkEvent) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        const { result, warning } = await runBenchmark({ ...wanted, mode, signal, onEvent: send });
        send({ type: "done", result, ...(warning ? { warning } : {}) });
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : "Benchmark failed" });
      }
      try {
        controller.close();
      } catch {} // the page left
    },
    cancel() {
      left.abort();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

export async function DELETE() {
  clearBenchmarks();
  return Response.json({ ok: true });
}
