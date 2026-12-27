import { isModelId } from "@/lib/catalog";
import { addPiece, parseChats } from "@/lib/chat-import";
import { importChats } from "@/lib/db";
import { engineConfig, engineConfigs } from "@/lib/engines";
import { BUILTIN_OLLAMA_ID } from "@/lib/engines/presets";
import { jsonError, readJson } from "@/lib/http";

// Adds chats read from a file to the ones there are: all of them, or none if anything is wrong. The page sends the list
// (FileChat[] as JSON) in pieces, { id, piece, last, text }, since it may be far larger than a request can be.
// `engine` and `model`, with the last one, are what a chat goes on with if the engine it was written with isn't here.
export async function POST(request: Request) {
  const { id, piece, last, text, engine, model } = await readJson(request);
  if (typeof id !== "string" || !id || id.length > 100 || !Number.isSafeInteger(piece) || (piece as number) < 0 || typeof text !== "string") {
    return jsonError("Invalid import", 400);
  }
  const whole = addPiece(id, piece as number, text, last === true);
  if (whole === null) return Response.json({ ok: true });
  if (typeof whole !== "string") return jsonError(whole.error, whole.status);

  let value: unknown;
  try {
    value = JSON.parse(whole);
  } catch {
    return jsonError("Invalid import", 400);
  }
  const parsed = parseChats(value);
  if ("error" in parsed) return jsonError(parsed.error, 400);
  const fallback = typeof engine === "string" && engineConfig(engine) && typeof model === "string" && isModelId(model) ? { engine, model } : null;
  const imported = importChats(parsed.chats, {
    engines: new Set(engineConfigs().map((e) => e.id)),
    choice: (chat) => fallback ?? { engine: BUILTIN_OLLAMA_ID, model: chat.model ?? "unknown" },
  });
  return Response.json({ ...imported, filesLeft: parsed.filesLeft }, { status: 201 });
}
