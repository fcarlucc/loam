// Chats as files: what Loam exports, and what it can read (its own files, and the exports of other apps). Used by the
// page, which reads the files, and by the server, which takes chats only in Loam's own format and checks them again
// (lib/chat-import.ts). Nothing here touches the page or the database.
import type { ChatSettings, NewAttachment, ReplyStats, Role } from "./types";

export const FORMAT = "loam-chats";
export const FORMAT_VERSION = 1;

// The whole tree of a chat. A message names the one it follows by its place in the list, always an earlier one, so a
// file means the same wherever it is read; several that follow the same one are its versions, the newest last.
export type FileMessage = {
  parent: number | null;
  role: Role;
  content: string;
  created_at: number;
  engine?: string;
  model?: string;
  thinking?: string;
  stats?: ReplyStats;
  summary?: string;
  attachments?: NewAttachment[];
};
export type FileChat = {
  title: string;
  engine?: string;
  model?: string;
  settings?: ChatSettings;
  pinned?: boolean;
  created_at: number;
  updated_at: number;
  leaf: number; // the last message of the branch on screen
  messages: FileMessage[];
};

const STAMP = `"format":"${FORMAT}","version":${FORMAT_VERSION}`;
// The file with these chats, each already written as JSON. In parts, so that a long history is never one string.
export const chatFileParts = (chats: string[]) => [`{${STAMP},"chats":[`, ...chats.flatMap((c, i) => (i ? [",\n", c] : [c])), "]}\n"];

const slug = (text: string) =>
  Array.from(
    text
      .normalize("NFC")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase(),
  )
    .slice(0, 60)
    .join("") || "chat";
export const chatFileName = (title: string, extension: "md" | "json") => `${slug(title)}.${extension}`;

// The conversation on screen as Markdown: what was said and by whom. Other versions and reasoning stay out, and files are named.
export function chatMarkdown(chat: FileChat) {
  const branch: FileMessage[] = [];
  for (let at: number | null = chat.messages.length ? chat.leaf : null; at !== null; at = chat.messages[at].parent) branch.unshift(chat.messages[at]);
  return `${[
    `# ${chat.title.replace(/\s+/g, " ")}`,
    ...branch.map((m) =>
      [
        `## ${m.role === "user" ? "You" : (m.model ?? "Assistant")}`,
        ...(m.attachments?.length ? [`*Attached: ${m.attachments.map((a) => a.name.replace(/([\\*_`[\]<])/g, "\\$1")).join(", ")}*`] : []),
        ...(m.content.trim() ? [m.content.trim()] : []),
      ].join("\n\n"),
    ),
  ].join("\n\n")}\n`;
}

// --- Reading -----------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v : "");
// A moment as those apps write it: seconds or milliseconds since 1970, or a date as text.
function time(v: unknown) {
  const n = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

export type Source = "Loam" | "ChatGPT" | "Claude" | "Open WebUI";
// `missing`: files the chats had and the export doesn't carry. `skipped`: entries that aren't a chat, or have nothing in them.
export type ReadChats = { chats: FileChat[]; sources: Source[]; missing: number; skipped: number };

// A message of another app, on its way in. `role` null: something between two messages (a tool's answer, a
// system prompt) that isn't kept, while what follows it is.
type Node = { id: string; parent: string | null; role: Role | null; content: string; at: number | null; model?: string; thinking?: string; attachments?: NewAttachment[] };

// The nodes as Loam's list of messages: parents first, versions in the order they were written. A reply that comes in
// several pieces (before and after using a tool) becomes one, since models expect turns to alternate.
function arrange(nodes: Node[], leafId: string | null): Pick<FileChat, "messages" | "leaf"> | null {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string | null, Node[]>();
  for (const n of nodes) {
    const parent = n.parent !== null && ids.has(n.parent) ? n.parent : null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(n);
    else children.set(parent, [n]);
  }
  for (const list of children.values()) list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

  // `continued`: only the beginning of a longer message, which took its place.
  const out: (FileMessage & { continued?: boolean; followed?: boolean })[] = [];
  const placeOf = new Map<string, number | null>();
  // From the first message down. What is in a circle is never reached, and is left out.
  const queue: { node: Node; parent: number | null }[] = (children.get(null) ?? []).map((node) => ({ node, parent: null })).reverse();
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { node, parent } = next;
    let place = parent;
    if (node.role && (node.content.trim() || node.thinking || node.attachments?.length)) {
      const before = parent === null ? null : out[parent];
      const piece = before?.role === node.role ? before : null;
      const join = (a?: string, b?: string) => [a, b].filter((s) => s?.trim()).join("\n\n");
      const thinking = join(piece?.thinking, node.thinking);
      const attachments = [...(piece?.attachments ?? []), ...(node.attachments ?? [])];
      const model = node.model ?? piece?.model;
      if (piece) piece.continued = true;
      else if (before) before.followed = true;
      place =
        out.push({
          parent: piece ? piece.parent : parent,
          role: node.role,
          content: piece ? join(piece.content, node.content) : node.content,
          created_at: node.at ?? before?.created_at ?? 0,
          ...(node.role === "assistant" && model ? { model } : {}),
          ...(thinking ? { thinking } : {}),
          ...(attachments.length ? { attachments } : {}),
        }) - 1;
    }
    placeOf.set(node.id, place);
    for (const child of (children.get(node.id) ?? []).toReversed()) queue.push({ node: child, parent: place });
  }

  const kept = out.map((m) => !m.continued || !!m.followed);
  const places: number[] = [];
  let count = 0;
  for (const k of kept) places.push(k ? count++ : -1);
  if (!count) return null;
  // The branch that was on screen; should it end on a beginning that was dropped, the newest one.
  const wanted = leafId === null ? null : (placeOf.get(leafId) ?? null);
  const leaf = wanted === null || places[wanted] < 0 ? count - 1 : places[wanted];
  const messages = out
    .filter((_, i) => kept[i])
    .map((m) => {
      const { continued, followed, ...message } = m;
      void continued;
      void followed;
      return { ...message, parent: m.parent === null ? null : places[m.parent] };
    });
  return { messages, leaf };
}

function finish(title: string, created: number | null, updated: number | null, tree: ReturnType<typeof arrange>): FileChat | null {
  if (!tree) return null;
  const times = tree.messages.map((m) => m.created_at).filter(Boolean);
  const start = created ?? (times.length ? times.reduce((a, b) => Math.min(a, b)) : Date.now());
  const end = updated ?? (times.length ? times.reduce((a, b) => Math.max(a, b)) : start);
  for (const m of tree.messages) m.created_at ||= start;
  const first = (tree.messages.find((m) => m.role === "user") ?? tree.messages[0]).content.replace(/\s+/g, " ").trim();
  const model = tree.messages.findLast((m) => m.model)?.model;
  return { title: title.trim() || Array.from(first).slice(0, 48).join("") || "Imported chat", ...(model ? { model } : {}), created_at: start, updated_at: Math.max(start, end), ...tree };
}

// ChatGPT: conversations.json (or conversations-000.json…), a list of chats, each with a tree of nodes in `mapping`.
// Tool calls and what tools answered, hidden messages and the model's reasoning summaries aren't part of the conversation.
function fromChatGPT(chat: Json): { chat: FileChat | null; missing: number } {
  let missing = 0;
  const nodes = Object.entries(chat.mapping as Json).map(([id, value]): Node => {
    const node = isObject(value) ? value : {};
    const message = isObject(node.message) ? node.message : {};
    const content = isObject(message.content) ? message.content : {};
    const meta = isObject(message.metadata) ? message.metadata : {};
    const author = isObject(message.author) ? text(message.author.role) : "";
    const shown =
      (author === "user" || author === "assistant") &&
      (content.content_type === "text" || content.content_type === "multimodal_text") &&
      (typeof message.recipient !== "string" || message.recipient === "all") &&
      meta.is_visually_hidden_from_conversation !== true;
    const parts = shown && Array.isArray(content.parts) ? content.parts : [];
    const said: string[] = [];
    for (const part of parts) {
      if (typeof part === "string") said.push(part);
      else if (isObject(part) && typeof part.text === "string") said.push(part.text); // what was said aloud
      else if (isObject(part) && typeof part.asset_pointer === "string") missing++;
    }
    return {
      id,
      parent: typeof node.parent === "string" ? node.parent : null,
      role: shown ? (author as Role) : null,
      // Marks for sources, in characters no font has: only ChatGPT's page can turn them into links.
      content: said.join("\n\n").replace(/\uE200[^\uE201]*\uE201/g, ""),
      at: time(message.create_time),
      ...(typeof meta.model_slug === "string" ? { model: meta.model_slug } : {}),
    };
  });
  const tree = arrange(nodes, text(chat.current_node) || null);
  return { chat: finish(text(chat.title), time(chat.create_time), time(chat.update_time), tree), missing };
}

// Claude: conversations.json, a list of chats, each with its messages in order in `chat_messages`. When messages name
// the one they follow, that is what counts. The text extracted from an attached document is in the file; pictures aren't.
function fromClaude(chat: Json): { chat: FileChat | null; missing: number } {
  let missing = 0;
  const list = (Array.isArray(chat.chat_messages) ? chat.chat_messages : []).filter(isObject);
  const linked = list.some((m) => typeof m.parent_message_uuid === "string");
  const nodes = list.map((m, i): Node => {
    const blocks = (Array.isArray(m.content) ? m.content : []).filter(isObject);
    const of = (type: string) =>
      blocks
        .filter((b) => b.type === type)
        .map((b) => text(b[type]))
        .filter((s) => s.trim())
        .join("\n\n");
    const attachments: NewAttachment[] = [];
    for (const a of (Array.isArray(m.attachments) ? m.attachments : []).filter(isObject)) {
      if (typeof a.extracted_content === "string" && a.extracted_content) attachments.push({ name: text(a.file_name) || "Attached text", type: "text/plain", kind: "text", data: a.extracted_content });
      else missing++;
    }
    if (Array.isArray(m.files)) missing += m.files.length;
    return {
      id: text(m.uuid) || `#${i}`,
      parent: linked ? text(m.parent_message_uuid) || null : i ? text(list[i - 1].uuid) || `#${i - 1}` : null,
      role: m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : null,
      content: of("text") || text(m.text),
      at: time(m.created_at),
      ...(of("thinking") ? { thinking: of("thinking") } : {}),
      ...(attachments.length ? { attachments } : {}),
    };
  });
  return { chat: finish(text(chat.name), time(chat.created_at), time(chat.updated_at), arrange(nodes, nodes.at(-1)?.id ?? null)), missing };
}

// Open WebUI: https://docs.openwebui.com/features/chat/chat-export-format. Reasoning is kept inside the reply, folded.
const FOLDED_REASONING = /<details\b[^>]*\btype="reasoning"[^>]*>\s*(?:<summary>[\s\S]*?<\/summary>)?([\s\S]*?)<\/details>\s*/g;
function fromOpenWebUI(entry: Json): { chat: FileChat | null; missing: number } {
  let missing = 0;
  const chat = isObject(entry.chat) ? entry.chat : entry;
  const history = chat.history as Json;
  const nodes = Object.entries(history.messages as Json).map(([id, value]): Node => {
    const m = isObject(value) ? value : {};
    if (Array.isArray(m.files)) missing += m.files.length;
    const role = m.role === "user" || m.role === "assistant" ? m.role : null;
    const thoughts: string[] = [];
    const content =
      role === "assistant"
        ? text(m.content).replace(FOLDED_REASONING, (_, inside: string) => {
            thoughts.push(
              inside
                .replace(/^[ \t]*(?:>|&gt;) ?/gm, "")
                .replace(/&lt;/g, "<")
                .replace(/&gt;/g, ">")
                .replace(/&quot;/g, '"')
                .replace(/&#x27;/g, "'")
                .replace(/&amp;/g, "&")
                .trim(),
            );
            return "";
          })
        : text(m.content);
    return {
      id,
      parent: typeof m.parentId === "string" ? m.parentId : null,
      role,
      content,
      at: time(m.timestamp),
      ...(typeof m.model === "string" ? { model: m.model } : {}),
      ...(thoughts.length ? { thinking: thoughts.join("\n\n") } : {}),
    };
  });
  const tree = arrange(nodes, text(history.currentId) || null);
  const found = finish(text(chat.title) || text(entry.title), time(entry.created_at), time(entry.updated_at), tree);
  return { chat: found && entry.pinned === true ? { ...found, pinned: true } : found, missing };
}

// The chats in a file, or why there are none. What is Loam's own is passed on as it is: the server checks it.
export function readChatFile(contents: string): ReadChats | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(contents);
  } catch {
    return { error: "it isn't a JSON file" };
  }
  if (isObject(data) && data.format === FORMAT) {
    if (typeof data.version !== "number" || data.version > FORMAT_VERSION) return { error: "it was written by a newer version of Loam. Update Loam to read it" };
    const chats = Array.isArray(data.chats) ? (data.chats as FileChat[]) : [];
    // A chat may have nothing in it, in a database from an early version.
    const written = chats.filter((c) => !(Array.isArray(c?.messages) && !c.messages.length));
    if (!written.length) return { error: "there are no chats in it" };
    return { chats: written, sources: ["Loam"], missing: 0, skipped: chats.length - written.length };
  }
  const out: ReadChats = { chats: [], sources: [], missing: 0, skipped: 0 };
  let known = false;
  for (const entry of Array.isArray(data) ? data : [data]) {
    const inner = isObject(entry) && isObject(entry.chat) ? entry.chat : entry;
    const found = !isObject(entry)
      ? null
      : isObject(entry.mapping)
        ? { source: "ChatGPT" as const, ...fromChatGPT(entry) }
        : Array.isArray(entry.chat_messages)
          ? { source: "Claude" as const, ...fromClaude(entry) }
          : isObject(inner) && isObject(inner.history) && isObject(inner.history.messages)
            ? { source: "Open WebUI" as const, ...fromOpenWebUI(entry) }
            : null;
    if (found) known = true;
    if (!found?.chat) {
      out.skipped++;
      continue;
    }
    out.chats.push(found.chat);
    out.missing += found.missing;
    if (!out.sources.includes(found.source)) out.sources.push(found.source);
  }
  if (!out.chats.length) return { error: known ? "its chats are empty" : "Loam doesn't know this kind of file" };
  return out;
}
