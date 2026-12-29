import { resolveOllama } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";
import { switchOllama, TookTooLong } from "@/lib/ollama-power";
import { storageIgnored } from "@/lib/storage";

// Starts or stops Ollama (see lib/ollama-power.ts), then waits until the engine answers (or stops answering).
export async function POST(request: Request) {
  const body = await readJson(request);
  const { action } = body;
  if (action !== "start" && action !== "stop") return jsonError("Invalid action", 400);
  const engine = resolveOllama(body.engine);
  if (engine instanceof Response) return engine;
  if (!engine.supports.power) return jsonError(`${engine.config.name} can't be started or stopped from here`, 400);
  if (action === "start" && engine.config.builtin && storageIgnored()) {
    return jsonError("You chose a folder for the models, and only Loam's launcher can start Ollama on it: start Loam with `npm run dev` or the `loam` command, or go back to this computer's folder in Models & memory", 409);
  }

  try {
    return Response.json(await switchOllama(engine, action));
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Something went wrong", e instanceof TookTooLong ? 504 : 500);
  }
}
