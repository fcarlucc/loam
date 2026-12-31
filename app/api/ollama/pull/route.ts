import { isValidModelName } from "@/lib/catalog";
import { engineFailure, resolveOllama } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";
import { downloadProblem } from "@/lib/storage";

// Downloads a model and relays Ollama's NDJSON progress. Closing the request aborts the download.
export async function POST(request: Request) {
  const body = await readJson(request);
  const { name } = body;
  if (typeof name !== "string" || !isValidModelName(name)) return jsonError("Invalid model name", 400);
  const engine = resolveOllama(body.engine);
  if (engine instanceof Response) return engine;

  // Gigabytes must not land on this computer when the user has chosen a disk for them.
  const problem = engine.config.builtin ? downloadProblem() : null;
  if (problem) return jsonError(problem, 409);

  let progress: ReadableStream<Uint8Array>;
  try {
    progress = await engine.pull!(name, request.signal);
  } catch (e) {
    return engineFailure(e);
  }
  return new Response(progress, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
