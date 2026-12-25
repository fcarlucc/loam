import { resolveOllama } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";
import { powerOllama } from "@/lib/ollama-power";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Starts or stops Ollama (see lib/ollama-power.ts), then waits until the engine answers (or stops answering).
export async function POST(request: Request) {
  const body = await readJson(request);
  const { action } = body;
  if (action !== "start" && action !== "stop") return jsonError("Invalid action", 400);
  const engine = resolveOllama(body.engine);
  if (engine instanceof Response) return engine;
  if (!engine.supports.power) return jsonError(`${engine.config.name} can't be started or stopped from here`, 400);

  try {
    await powerOllama(action);
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Something went wrong", 500);
  }
  const running = action === "start";
  const deadline = Date.now() + (running ? 20000 : 8000);
  while (Date.now() < deadline) {
    if ((await engine.status()).running === running) return Response.json(await engine.status());
    await sleep(400);
  }
  return jsonError(running ? "Ollama didn't start within 20 seconds" : "Ollama didn't stop within 8 seconds", 504);
}
