import { isModelId } from "@/lib/catalog";
import { QUESTION_MAX, QUESTION_TOO_LONG } from "@/lib/compare";
import { addMessage, createChat, getChat, getDefaults, transaction } from "@/lib/db";
import { acceptsModel, resolveEngine } from "@/lib/engines";
import { jsonError, readJson } from "@/lib/http";
import { makeTitle } from "@/lib/title";
import type { ReplyStats } from "@/lib/types";

const TEXT_MAX = 2_000_000;
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

// The figures of the answer, as /api/compare gave them to the page. They come back from it, so they are checked.
function parseStats(input: unknown): ReplyStats | undefined {
  if (!input || typeof input !== "object") return undefined;
  const s = input as Record<string, unknown>;
  const [tokens, tokensPerSecond, promptTokens, loadMs, totalMs, contextUsed] = ["tokens", "tokensPerSecond", "promptTokens", "loadMs", "totalMs", "contextUsed"].map((k) => number(s[k]));
  if (tokens === null || tokensPerSecond === null || promptTokens === null || loadMs === null || totalMs === null || contextUsed === null) return undefined;
  const contextSize = number(s.contextSize);
  const thinkingMs = number(s.thinkingMs);
  return { tokens, tokensPerSecond, promptTokens, loadMs, totalMs, contextUsed, ...(contextSize ? { contextSize } : {}), ...(thinkingMs ? { thinkingMs } : {}) };
}

// A comparison saves nothing. When the user wants to go on with one of the two answers, this makes a chat of it:
// the question, that answer, and the model that gave it, with the default settings it was given. Answers { chat }.
export async function POST(request: Request) {
  const { engine: engineId, model, prompt, text, thinking, stats } = await readJson(request);
  if (typeof model !== "string" || !isModelId(model)) return jsonError("Invalid model name", 400);
  if (typeof prompt !== "string" || !prompt.trim()) return jsonError("Invalid prompt", 400);
  if (prompt.trim().length > QUESTION_MAX) return jsonError(QUESTION_TOO_LONG, 400);
  if (typeof text !== "string" || !text.trim() || text.length > TEXT_MAX) return jsonError("Invalid answer", 400);
  if (thinking !== undefined && (typeof thinking !== "string" || thinking.length > TEXT_MAX)) return jsonError("Invalid answer", 400);
  const engine = resolveEngine(engineId);
  if (engine instanceof Response) return engine;
  if (!acceptsModel(engine, model)) return jsonError("Invalid model name", 400);

  const content = prompt.trim();
  const id = transaction(() => {
    const chatId = createChat(makeTitle(content), engine.config.id, model, getDefaults());
    const question = addMessage(chatId, "user", content, null);
    addMessage(chatId, "assistant", text, question, { engine: engine.config.id, model, stats: parseStats(stats), ...(thinking ? { thinking } : {}) });
    return chatId;
  });
  return Response.json({ chat: getChat(id) });
}
