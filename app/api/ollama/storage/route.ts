import { resolveOllama } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";
import { switchOllama } from "@/lib/ollama-power";
import { modelStorage, storageApplies } from "@/lib/storage";
import { prepareFolder, writeChoice } from "@/scripts/model-storage.mjs";

// Where the built-in Ollama keeps its models: Ollama's own folder, or one the user has chosen.
export async function GET() {
  return Response.json(await modelStorage(), { headers: { "Cache-Control": "no-store" } });
}

// Changes it: `folder` is a full path, or null for Ollama's own. No model is copied, moved or deleted. Where the
// choice counts at once Ollama is started again on it, which ends a reply being written.
export async function PUT(request: Request) {
  const { folder } = await readJson(request);
  if (folder !== null && typeof folder !== "string") return jsonError("Invalid folder", 400);
  const applies = storageApplies();
  // Going back to this computer's models is always possible.
  if (folder !== null && applies === "no") return jsonError("Ollama isn't started by Loam here, so its folder can't be chosen", 409);
  let choice = null;
  try {
    if (folder !== null) choice = prepareFolder(folder);
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "That folder can't be used", 400);
  }
  if (applies !== "live") {
    writeChoice(choice);
    return Response.json(await modelStorage());
  }
  const engine = resolveOllama(undefined);
  if (engine instanceof Response) return engine;
  try {
    // In this order: Ollama never runs on one folder while the app says another.
    await switchOllama(engine, "stop");
    writeChoice(choice);
    await switchOllama(engine, "start");
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Something went wrong", 500);
  }
  return Response.json(await modelStorage());
}
