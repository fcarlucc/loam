// The server's side of importing chats: what the page sends is checked in full, as it may come from any file.
import { MAX_ATTACHMENTS, parseAttachments } from "./attachments";
import { isModelId } from "./catalog";
import type { FileChat, FileMessage } from "./chat-file";
import { parseSettings } from "./settings";
import type { NewAttachment, ReplyStats } from "./types";

export const MAX_MESSAGES = 50_000; // per chat
const TITLE_MAX = 120; // as when renaming one
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 8.64e15;
const isPlace = (v: unknown, before: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < before;

const STATS = ["tokens", "tokensPerSecond", "promptTokens", "loadMs", "totalMs", "contextUsed"] as const;
const OPTIONAL_STATS = ["contextSize", "thinkingMs"] as const;
// Measures the page can show, or none: a chat isn't refused for them.
function parseStats(v: unknown): ReplyStats | undefined {
  if (!isObject(v)) return undefined;
  const good = (key: string) => typeof v[key] === "number" && Number.isFinite(v[key]) && v[key] >= 0;
  if (!STATS.every(good)) return undefined;
  return Object.fromEntries([...STATS, ...OPTIONAL_STATS.filter(good)].map((k) => [k, v[k]])) as unknown as ReplyStats;
}

// Files beyond what a message takes (another app may allow more or larger ones) are left out and counted.
function parseFiles(v: unknown): { files: NewAttachment[]; left: number } | null {
  if (v === undefined) return { files: [], left: 0 };
  if (!Array.isArray(v)) return null;
  const files: NewAttachment[] = [];
  let left = 0;
  for (const file of v) {
    const next = files.length < MAX_ATTACHMENTS && parseAttachments([...files, file]);
    if (Array.isArray(next)) files.push(next[next.length - 1]);
    else left++;
  }
  return { files, left };
}

export type ParsedChats = { chats: FileChat[]; filesLeft: number };

export function parseChats(value: unknown): ParsedChats | { error: string } {
  if (!Array.isArray(value) || !value.length) return { error: "There are no chats to import" };
  let filesLeft = 0;
  const chats: FileChat[] = [];
  for (const [i, chat] of value.entries()) {
    const bad = (why: string) => ({ error: `Chat ${i + 1} can't be imported: ${why}. Nothing was imported.` });
    if (!isObject(chat) || typeof chat.title !== "string" || !chat.title.trim()) return bad("it has no title");
    const title = Array.from(chat.title.trim()).slice(0, TITLE_MAX).join("");
    if (!isTime(chat.created_at) || !isTime(chat.updated_at)) return bad("its dates aren't valid");
    const settings = parseSettings(chat.settings);
    if (!settings) return bad("its settings aren't valid");
    if (!Array.isArray(chat.messages) || !chat.messages.length) return bad("it has no messages");
    if (chat.messages.length > MAX_MESSAGES) return bad("it has too many messages");
    if (!isPlace(chat.leaf, chat.messages.length)) return bad("its messages don't follow one another");
    const messages: FileMessage[] = [];
    for (const [at, m] of chat.messages.entries()) {
      if (!isObject(m) || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return bad("one of its messages isn't valid");
      // Always an earlier one: there can be no circle.
      if (m.parent !== null && !isPlace(m.parent, at)) return bad("its messages don't follow one another");
      if (!isTime(m.created_at)) return bad("its dates aren't valid");
      const files = parseFiles(m.attachments);
      if (!files) return bad("one of its messages isn't valid");
      filesLeft += files.left;
      const reply = m.role === "assistant";
      const stats = reply ? parseStats(m.stats) : undefined;
      messages.push({
        parent: m.parent,
        role: m.role,
        content: m.content,
        created_at: m.created_at,
        ...(reply && typeof m.model === "string" && isModelId(m.model) ? { model: m.model, ...(typeof m.engine === "string" ? { engine: m.engine } : {}) } : {}),
        ...(reply && typeof m.thinking === "string" && m.thinking ? { thinking: m.thinking } : {}),
        ...(stats ? { stats } : {}),
        ...(typeof m.summary === "string" && m.summary.trim() ? { summary: m.summary } : {}),
        ...(files.files.length ? { attachments: files.files } : {}),
      });
    }
    chats.push({
      title,
      settings,
      ...(chat.pinned === true ? { pinned: true } : {}),
      ...(typeof chat.model === "string" && isModelId(chat.model) ? { model: chat.model, ...(typeof chat.engine === "string" ? { engine: chat.engine } : {}) } : {}),
      created_at: chat.created_at,
      updated_at: chat.updated_at,
      leaf: chat.leaf,
      messages,
    });
  }
  return { chats, filesLeft };
}

// The chats of an import, on their way from the page: more than one request can carry, so they come in pieces and are
// put together here. One import at a time: a new one takes the place of one left halfway.
const MAX_CHARS = 400_000_000; // under the longest text Node can hold
const FORGET_AFTER_MS = 5 * 60_000;
type Upload = { id: string; pieces: string[]; chars: number; timer: ReturnType<typeof setTimeout> };
const g = globalThis as unknown as { __import?: Upload };

export function dropUpload() {
  clearTimeout(g.__import?.timer);
  g.__import = undefined;
}

// Adds a piece. Returns the whole text once the last one is in, null before.
export function addPiece(id: string, piece: number, text: string, last: boolean): string | null | { error: string; status: number } {
  if (piece === 0) dropUpload();
  const upload: Omit<Upload, "timer"> | undefined = piece === 0 ? { id, pieces: [], chars: 0 } : g.__import;
  if (!upload || upload.id !== id || upload.pieces.length !== piece) return { error: "This import was interrupted. Choose the file again.", status: 409 };
  if (upload.chars + text.length > MAX_CHARS) {
    dropUpload();
    return { error: "These chats are too large to import together. Choose fewer files at a time.", status: 413 };
  }
  upload.pieces.push(text);
  upload.chars += text.length;
  clearTimeout(g.__import?.timer);
  if (last) {
    dropUpload();
    return upload.pieces.join("");
  }
  const timer = setTimeout(dropUpload, FORGET_AFTER_MS);
  timer.unref();
  g.__import = { ...upload, timer };
  return null;
}
