import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BenchmarkDetails } from "./benchmark-types";
import type { ArenaVote } from "./arena";
import type { FileChat } from "./chat-file";
import { BackupError, restoreBackup, UNLINK_MESSAGES, writeBackup } from "./backup";
import { openDatabase } from "./data-dir";
import { migrate } from "./migrations";
import { isKeepAlive, KEEP_ALIVE_DEFAULT, parseSettings } from "./settings";
import type {
  Attachment,
  BenchmarkResult,
  ChatMessage,
  ChatSettings,
  ChatSummary,
  EngineKind,
  ModelChoice,
  NewAttachment,
  ReplyStats,
  Role,
  SearchHit,
  Usage,
} from "./types";

// Title of chats created by earlier versions before their first message.
export const DEFAULT_TITLE = "New chat";

// One connection, opened on first use and kept across dev hot reloads.
const g = globalThis as unknown as { __db?: DatabaseSync; __restores?: number };
let migrated = false;

function db() {
  if (!g.__db) {
    // The system's folder for app data, or the one LOAM_DATA_DIR names: the tests use a throwaway folder
    // instead of your chats. A database from an earlier version is moved there first (lib/data-dir.ts).
    g.__db = openDatabase({ log: (message) => console.log(`[loam] ${message}`) }).conn;
  }
  // Runs once per module load, so a hot reload also migrates the connection it inherits.
  if (!migrated) {
    migrate(g.__db);
    migrated = true;
  }
  return g.__db;
}

// How many times a backup has been restored since the app started. What waits for an engine and then writes to a chat
// compares it with what it was before: the chat it was for is gone.
export const restoreCount = () => g.__restores ?? 0;

// Everything, in one file (see lib/backup.ts).
export const saveBackup = (file: string) => writeBackup(db(), file);

// Replaces everything with a backup that has been checked. What was there is first saved next to the database, in
// backups/: returns that file.
export function restoreFrom(file: string) {
  const { file: current } = db().prepare("PRAGMA database_list").get() as { file: string };
  const dir = path.join(path.dirname(current), "backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copy = path.join(dir, `before-restore-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  writeBackup(db(), copy);
  try {
    restoreBackup(db(), file);
  } catch (e) {
    throw new BackupError(`The restore failed (${e instanceof Error ? e.message : String(e)}). A copy of your chats from before it is in ${copy}`, { cause: e });
  } finally {
    g.__restores = restoreCount() + 1; // even if it fails: it may have been after the chats were replaced
  }
  return copy;
}

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// messages.copied: written in this chat, copied from the chat this one was branched off, or read from a file. Only the
// first count as use of a model.
const COPIED = 1;
const IMPORTED = 2;

type ChatRow = Omit<ChatSummary, "settings" | "pinned"> & { settings: string | null; pinned: number };
type MessageRow = {
  id: number;
  parent_id: number | null;
  role: Role;
  content: string;
  stats: string | null;
  thinking: string | null;
  copied: number;
  engine: string | null;
  model: string | null;
  summary: string | null;
};

const CHAT_COLUMNS = "id, title, engine, model, settings, branch_of, pinned, created_at, updated_at";
const toChat = ({ settings, pinned, ...row }: ChatRow): ChatSummary => ({
  ...row,
  pinned: pinned === 1,
  settings: parseSettings(parseJson(settings)) ?? {},
});

export function transaction<T>(fn: () => T): T {
  db().exec("BEGIN");
  try {
    const result = fn();
    db().exec("COMMIT");
    return result;
  } catch (e) {
    db().exec("ROLLBACK");
    throw e;
  }
}

export function listChats() {
  return (db().prepare(`SELECT ${CHAT_COLUMNS} FROM chats ORDER BY updated_at DESC, id DESC`).all() as ChatRow[]).map(toChat);
}

export function getChat(id: number) {
  const row = db().prepare(`SELECT ${CHAT_COLUMNS} FROM chats WHERE id = ?`).get(id) as ChatRow | undefined;
  return row && toChat(row);
}

export function createChat(title: string, engine: string, model: string, settings: ChatSettings) {
  const now = Date.now();
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO chats (title, engine, model, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(title, engine, model, JSON.stringify(settings), now, now);
  return Number(lastInsertRowid);
}

// None of these counts as activity: the chat keeps its date.
export function updateChat(id: number, fields: { title?: string; engine?: string; model?: string; settings?: ChatSettings; pinned?: boolean }) {
  if (fields.title !== undefined) db().prepare("UPDATE chats SET title = ? WHERE id = ?").run(fields.title, id);
  if (fields.engine !== undefined) db().prepare("UPDATE chats SET engine = ? WHERE id = ?").run(fields.engine, id);
  if (fields.model !== undefined) db().prepare("UPDATE chats SET model = ? WHERE id = ?").run(fields.model, id);
  if (fields.settings !== undefined) {
    db().prepare("UPDATE chats SET settings = ? WHERE id = ?").run(JSON.stringify(fields.settings), id);
  }
  if (fields.pinned !== undefined) db().prepare("UPDATE chats SET pinned = ? WHERE id = ?").run(fields.pinned ? 1 : 0, id);
}

// Deletes a chat and its messages for good: besides secure_delete, the search index is compacted (it can
// keep words of deleted messages in old segments) and the WAL is checkpointed and truncated (it keeps
// earlier copies of changed pages).
export function deleteChat(id: number) {
  transaction(() => {
    db().prepare(`${UNLINK_MESSAGES} AND chat_id = ?`).run(id);
    db().prepare("DELETE FROM chats WHERE id = ?").run(id);
  });
  db().exec("INSERT INTO messages_fts (messages_fts) VALUES ('optimize')");
  db().exec("PRAGMA wal_checkpoint(TRUNCATE)");
}

function messageRows(chatId: number) {
  return db()
    .prepare("SELECT id, parent_id, role, content, stats, thinking, copied, engine, model, summary FROM messages WHERE chat_id = ? ORDER BY id")
    .all(chatId) as MessageRow[];
}

// A message of this chat (null when the id belongs to another chat or doesn't exist).
export function getMessage(chatId: number, id: number) {
  return (
    (db().prepare("SELECT id, parent_id, role FROM messages WHERE id = ? AND chat_id = ?").get(id, chatId) as
      | Pick<MessageRow, "id" | "parent_id" | "role">
      | undefined) ?? null
  );
}

export function getLeafId(chatId: number) {
  const row = db().prepare("SELECT leaf_id FROM chats WHERE id = ?").get(chatId) as { leaf_id: number | null } | undefined;
  return row?.leaf_id ?? null;
}

// The branch ending at `leafId` (by default the one on screen), first message first, with each message's versions.
// Everything sent to the model is built from this, so other branches never leak into its context.
export function getPath(chatId: number, leafId: number | null = getLeafId(chatId)): ChatMessage[] {
  const rows = messageRows(chatId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const siblings = new Map<number | null, number[]>();
  for (const r of rows) siblings.set(r.parent_id, [...(siblings.get(r.parent_id) ?? []), r.id]);
  const attachments = attachmentsOf(chatId);

  const path: ChatMessage[] = [];
  for (let row = leafId === null ? undefined : byId.get(leafId); row; row = row.parent_id === null ? undefined : byId.get(row.parent_id)) {
    const ids = siblings.get(row.parent_id) ?? [row.id];
    const stats = parseJson(row.stats) as ReplyStats | undefined;
    const files = attachments.get(row.id);
    path.unshift({
      id: row.id,
      role: row.role,
      content: row.content,
      ...(row.role === "assistant" && row.model ? { model: row.model, ...(row.engine ? { engine: row.engine } : {}) } : {}),
      ...(files ? { attachments: files } : {}),
      ...(row.thinking ? { thinking: row.thinking } : {}),
      ...(stats ? { stats } : {}),
      ...(ids.length > 1 ? { versions: { ids, index: ids.indexOf(row.id) } } : {}),
      ...(row.copied === COPIED ? { copied: true } : {}),
      ...(row.summary ? { summary: row.summary } : {}),
    });
  }
  return path;
}

// Adds a message after `parentId` and makes it the end of the branch on screen. Returns its id.
export function addMessage(
  chatId: number,
  role: Role,
  content: string,
  parentId: number | null,
  reply?: { engine: string; model: string; stats?: ReplyStats; thinking?: string },
) {
  const now = Date.now();
  const { lastInsertRowid } = db()
    .prepare(
      "INSERT INTO messages (chat_id, parent_id, role, content, engine, model, stats, thinking, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      chatId,
      parentId,
      role,
      content,
      reply?.engine ?? null,
      reply?.model ?? null,
      reply?.stats ? JSON.stringify(reply.stats) : null,
      reply?.thinking ?? null,
      now,
    );
  const id = Number(lastInsertRowid);
  db().prepare("UPDATE chats SET updated_at = ?, leaf_id = ? WHERE id = ?").run(now, id, chatId);
  return id;
}

type AttachmentRow = Attachment & { id: number; message_id: number };

export function addAttachments(messageId: number, list: NewAttachment[]) {
  const insert = db().prepare(
    "INSERT INTO attachments (message_id, name, type, kind, size, text, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const now = Date.now();
  for (const a of list) {
    if (a.kind === "image") {
      const bytes = Buffer.from(a.data, "base64");
      insert.run(messageId, a.name, a.type, a.kind, bytes.length, null, bytes, now);
    } else {
      insert.run(messageId, a.name, a.type, a.kind, Buffer.byteLength(a.data), a.data, null, now);
    }
  }
}

// A new version of a message keeps the files of the one it replaces.
export function copyAttachments(fromMessageId: number, toMessageId: number) {
  db()
    .prepare(
      `INSERT INTO attachments (message_id, name, type, kind, size, text, data, created_at)
       SELECT ?, name, type, kind, size, text, data, ? FROM attachments WHERE message_id = ? ORDER BY id`,
    )
    .run(toMessageId, Date.now(), fromMessageId);
}

// What the page shows about each message's files, by message id (only messages that have any).
function attachmentsOf(chatId: number) {
  const rows = db()
    .prepare(
      `SELECT a.id, a.message_id, a.name, a.type, a.kind, a.size FROM attachments a
       JOIN messages m ON m.id = a.message_id WHERE m.chat_id = ? ORDER BY a.id`,
    )
    .all(chatId) as AttachmentRow[];
  const byMessage = new Map<number, Attachment[]>();
  for (const { message_id, ...a } of rows) byMessage.set(message_id, [...(byMessage.get(message_id) ?? []), a]);
  return byMessage;
}

// What goes to the model for one message: text files, and images as base64 with their MIME type.
export function attachmentContents(messageId: number) {
  const rows = db()
    .prepare("SELECT name, type, kind, text, data FROM attachments WHERE message_id = ? ORDER BY id")
    .all(messageId) as { name: string; type: string; kind: Attachment["kind"]; text: string | null; data: Uint8Array | null }[];
  return {
    files: rows.filter((r) => r.kind === "text").map((r) => ({ name: r.name, text: r.text ?? "" })),
    images: rows.filter((r) => r.kind === "image").map((r) => ({ data: Buffer.from(r.data ?? new Uint8Array()).toString("base64"), type: r.type })),
  };
}

export function getAttachment(id: number) {
  return db().prepare("SELECT id, name, type, kind, size, text, data FROM attachments WHERE id = ?").get(id) as
    | (Attachment & { id: number; text: string | null; data: Uint8Array | null })
    | undefined;
}

// Keeps a compaction's summary on the last message it covers, or removes it (null). Not counted as activity.
export function setSummary(chatId: number, messageId: number, summary: string | null) {
  db().prepare("UPDATE messages SET summary = ? WHERE id = ? AND chat_id = ?").run(summary, messageId, chatId);
}

// Starts a new chat from the branch ending at `messageId`, so the conversation can go on there in another
// direction while this chat stays as it is. Only that branch is copied, without the other versions of its
// messages. Messages, files, reasoning, stats and summaries are copies, not shared rows, so deleting either chat leaves
// the other whole. Returns the new chat's id.
export function branchChat(chatId: number, messageId: number, title: string, settings: ChatSettings) {
  return transaction(() => {
    // Walks up from the message to the first one; a parent always has a smaller id than its replies.
    const rows = db()
      .prepare(
        `WITH RECURSIVE branch(id) AS (
           SELECT id FROM messages WHERE id = ? AND chat_id = ?
           UNION ALL
           SELECT m.parent_id FROM messages m JOIN branch b ON m.id = b.id WHERE m.parent_id IS NOT NULL
         )
         SELECT m.id, m.role, m.content, m.engine, m.model, m.stats, m.thinking, m.summary, m.created_at
           FROM messages m JOIN branch USING (id) ORDER BY m.id`,
      )
      .all(messageId, chatId) as (Pick<MessageRow, "id" | "role" | "content" | "stats" | "thinking" | "summary"> & {
      engine: string | null;
      model: string | null;
      created_at: number;
    })[];
    if (!rows.length) throw new Error("Message not found");

    const now = Date.now();
    const { lastInsertRowid } = db()
      .prepare(
        `INSERT INTO chats (title, engine, model, settings, branch_of, created_at, updated_at)
         SELECT ?, engine, model, ?, id, ?, ? FROM chats WHERE id = ?`,
      )
      .run(title, JSON.stringify(settings), now, now, chatId);
    const branchId = Number(lastInsertRowid);
    const insert = db().prepare(
      `INSERT INTO messages (chat_id, parent_id, role, content, engine, model, stats, thinking, summary, created_at, copied)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${COPIED})`,
    );
    let parent: number | null = null;
    for (const m of rows) {
      const copy: number = Number(
        insert.run(branchId, parent, m.role, m.content, m.engine, m.model, m.stats, m.thinking, m.summary, m.created_at).lastInsertRowid,
      );
      copyAttachments(m.id, copy);
      parent = copy;
    }
    db().prepare("UPDATE chats SET leaf_id = ? WHERE id = ?").run(parent, branchId);
    return branchId;
  });
}

// A chat as it is written in a file: its whole tree, with each message's place in the list in the role of its id.
export function exportChat(id: number): FileChat | null {
  const chat = getChat(id);
  if (!chat) return null;
  const rows = db()
    .prepare("SELECT id, parent_id, role, content, engine, model, stats, thinking, summary, created_at FROM messages WHERE chat_id = ? ORDER BY id")
    .all(id) as (Omit<MessageRow, "copied"> & { created_at: number })[];
  const files = db()
    .prepare("SELECT a.message_id, a.name, a.type, a.kind, a.text, a.data FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.chat_id = ? ORDER BY a.id")
    .all(id) as { message_id: number; name: string; type: string; kind: Attachment["kind"]; text: string | null; data: Uint8Array | null }[];
  const attachments = new Map<number, NewAttachment[]>();
  for (const f of files) {
    const data = f.kind === "image" ? Buffer.from(f.data ?? new Uint8Array()).toString("base64") : (f.text ?? "");
    attachments.set(f.message_id, [...(attachments.get(f.message_id) ?? []), { name: f.name, type: f.type, kind: f.kind, data }]);
  }
  // A parent always has a smaller id than its replies, so it comes first in the list too.
  const place = new Map(rows.map((r, i) => [r.id, i]));
  return {
    title: chat.title,
    engine: chat.engine,
    model: chat.model,
    settings: chat.settings,
    ...(chat.pinned ? { pinned: true } : {}),
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    leaf: place.get(getLeafId(id) ?? -1) ?? rows.length - 1,
    messages: rows.map((r) => {
      const stats = parseJson(r.stats) as ReplyStats | undefined;
      return {
        parent: r.parent_id === null ? null : (place.get(r.parent_id) ?? null),
        role: r.role,
        content: r.content,
        created_at: r.created_at,
        ...(r.model ? { model: r.model, ...(r.engine ? { engine: r.engine } : {}) } : {}),
        ...(r.thinking ? { thinking: r.thinking } : {}),
        ...(stats ? { stats } : {}),
        ...(r.summary ? { summary: r.summary } : {}),
        ...(attachments.has(r.id) ? { attachments: attachments.get(r.id) } : {}),
      };
    }),
  };
}

// Adds chats read from a file (already checked, see lib/chat-import.ts), all or none. A chat keeps its engine and model if
// the engine is one of `engines`, else it takes `choice`. Its messages don't count as use: they were written elsewhere.
export function importChats(chats: FileChat[], { engines, choice }: { engines: Set<string>; choice: (chat: FileChat) => ModelChoice }) {
  const addChat = db().prepare("INSERT INTO chats (title, engine, model, settings, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const addRow = db().prepare(
    `INSERT INTO messages (chat_id, parent_id, role, content, engine, model, stats, thinking, summary, created_at, copied)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${IMPORTED})`,
  );
  const setLeaf = db().prepare("UPDATE chats SET leaf_id = ? WHERE id = ?");
  return transaction(() => {
    let messages = 0;
    for (const chat of chats) {
      const goesOn = chat.engine && chat.model && engines.has(chat.engine) ? { engine: chat.engine, model: chat.model } : choice(chat);
      const id = Number(
        addChat.run(chat.title, goesOn.engine, goesOn.model, JSON.stringify(chat.settings ?? {}), chat.pinned ? 1 : 0, chat.created_at, chat.updated_at).lastInsertRowid,
      );
      const ids: number[] = [];
      for (const m of chat.messages) {
        const row = addRow.run(
          id,
          m.parent === null ? null : ids[m.parent],
          m.role,
          m.content,
          m.engine && engines.has(m.engine) ? m.engine : null,
          m.model ?? null,
          m.stats ? JSON.stringify(m.stats) : null,
          m.thinking ?? null,
          m.summary ?? null,
          m.created_at,
        );
        ids.push(Number(row.lastInsertRowid));
        if (m.attachments) addAttachments(ids[ids.length - 1], m.attachments);
      }
      setLeaf.run(ids[chat.leaf], id);
      messages += ids.length;
    }
    return { chats: chats.length, messages };
  });
}

// Shows another version of a message: the branch continues with its newest follow-ups.
// Browsing versions doesn't count as activity, so the chat keeps its place in the sidebar.
export function selectVersion(chatId: number, messageId: number) {
  let leaf = messageId;
  for (;;) {
    const child = db()
      .prepare("SELECT MAX(id) AS id FROM messages WHERE chat_id = ? AND parent_id = ?")
      .get(chatId, leaf) as { id: number | null };
    if (child.id === null) break;
    leaf = child.id;
  }
  db().prepare("UPDATE chats SET leaf_id = ? WHERE id = ?").run(leaf, chatId);
}

// Chats whose title matches (if none of their messages does), then messages (any version) ranked by relevance.
// The query is reduced to plain words, so user input can't break the search syntax; the last word may be partial.
export function search(query: string, limit = 40): SearchHit[] {
  const words = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (words.length === 0) return [];
  const match = words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" ");
  const like = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  const titles = db()
    .prepare(`SELECT id AS chatId, title FROM chats WHERE title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 10`)
    .all(like) as { chatId: number; title: string }[];
  const messages = db()
    .prepare(
      `SELECT m.chat_id AS chatId, c.title, m.id AS messageId, m.role,
              snippet(messages_fts, 0, char(2), char(3), '…', 14) AS snippet -- see MARK_START / MARK_END
         FROM messages_fts
         JOIN messages m ON m.id = messages_fts.rowid
         JOIN chats c ON c.id = m.chat_id
        WHERE messages_fts MATCH ?
        ORDER BY rank
        LIMIT ?`,
    )
    .all(match, limit) as SearchHit[];
  // A title hit is only worth listing for chats that have no matching message.
  const withMessages = new Set(messages.map((m) => m.chatId));
  const titleHits = titles.filter((t) => !withMessages.has(t.chatId)).map((t) => ({ ...t, messageId: null, role: null, snippet: null }));
  return [...titleHits, ...messages];
}

function getAppSetting(key: string): unknown {
  const row = db().prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined;
  return parseJson(row?.value);
}

function setAppSetting(key: string, value: unknown) {
  db()
    .prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(value));
}

// Settings applied to new chats.
export const getDefaults = (): ChatSettings => parseSettings(getAppSetting("chat_defaults")) ?? {};
export const setDefaults = (settings: ChatSettings) => setAppSetting("chat_defaults", settings);

// How long models stay in memory after a reply (seconds, see KEEP_ALIVE_CHOICES).
export const getKeepAlive = (): number => {
  const value = getAppSetting("keep_alive");
  return isKeepAlive(value) ? value : KEEP_ALIVE_DEFAULT;
};
export const setKeepAlive = (seconds: number) => setAppSetting("keep_alive", seconds);

// The votes of the blind comparison (lib/arena.ts), kept only while the user wants them to be.
export const getKeepVotes = (): boolean => getAppSetting("arena_keep_votes") === true;
export const setKeepVotes = (keep: boolean) => setAppSetting("arena_keep_votes", keep);

export function addVote({ a, b, vote }: Pick<ArenaVote, "a" | "b" | "vote">) {
  db()
    .prepare("INSERT INTO arena_votes (created_at, engine_a, model_a, engine_b, model_b, vote) VALUES (?, ?, ?, ?, ?, ?)")
    .run(Date.now(), a.engine, a.model, b.engine, b.model, vote);
}

export function listVotes(limit = 200): ArenaVote[] {
  const rows = db().prepare("SELECT * FROM arena_votes ORDER BY id DESC LIMIT ?").all(limit) as {
    id: number;
    created_at: number;
    engine_a: string;
    model_a: string;
    engine_b: string;
    model_b: string;
    vote: ArenaVote["vote"];
  }[];
  return rows.map((r) => ({ id: r.id, createdAt: r.created_at, a: { engine: r.engine_a, model: r.model_a }, b: { engine: r.engine_b, model: r.model_b }, vote: r.vote }));
}

export function clearVotes() {
  db().exec("DELETE FROM arena_votes");
  db().exec("PRAGMA wal_checkpoint(TRUNCATE)");
}

// Usage overview: totals, replies per day (last 30 days, local time) and per model. Messages copied into a
// branched chat were counted where they were written; imported ones were written elsewhere.
export function getUsage(): Usage {
  const since = Date.now() - 30 * 24 * 3600 * 1000;
  const totals = db()
    .prepare(
      `SELECT (SELECT count(*) FROM chats) AS chats,
              count(*) FILTER (WHERE role = 'user') AS sent,
              count(*) FILTER (WHERE role = 'assistant') AS replies,
              coalesce(sum(json_extract(stats, '$.tokens')), 0) AS tokens,
              coalesce(sum(json_extract(stats, '$.totalMs')), 0) AS generatingMs
         FROM messages WHERE copied = 0`,
    )
    .get() as Usage["totals"];
  const daily = db()
    .prepare(
      `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day, count(*) AS replies,
              coalesce(sum(json_extract(stats, '$.tokens')), 0) AS tokens
         FROM messages WHERE role = 'assistant' AND copied = 0 AND created_at >= ?
        GROUP BY day ORDER BY day`,
    )
    .all(since) as Usage["daily"];
  // A reply that spent over a second loading the model counts as a cold start.
  const models = db()
    .prepare(
      `SELECT coalesce(engine, 'ollama') AS engine, model, count(*) AS replies,
              coalesce(sum(json_extract(stats, '$.tokens')), 0) AS tokens,
              avg(json_extract(stats, '$.tokensPerSecond')) AS avgTokensPerSecond,
              count(*) FILTER (WHERE json_extract(stats, '$.loadMs') > 1000) AS coldStarts,
              avg(json_extract(stats, '$.loadMs')) FILTER (WHERE json_extract(stats, '$.loadMs') > 1000) AS avgColdLoadMs
         FROM messages WHERE role = 'assistant' AND copied = 0 AND model IS NOT NULL
        GROUP BY engine, model ORDER BY replies DESC`,
    )
    .all() as Usage["models"];
  return { totals, daily, models };
}

export function addBenchmark(r: Omit<BenchmarkResult, "id" | "createdAt">) {
  db()
    .prepare(
      `INSERT INTO benchmarks (engine, model, created_at, cold, tokens, tokens_per_second, prompt_per_second, load_ms, total_ms, protocol, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(r.engine, r.model, Date.now(), r.cold ? 1 : 0, r.tokens, r.tokensPerSecond, r.promptPerSecond, r.loadMs, r.totalMs, r.protocol, r.details ? JSON.stringify(r.details) : null);
}

export function listBenchmarks(): BenchmarkResult[] {
  const rows = db()
    .prepare(
      `SELECT id, engine, model, created_at AS createdAt, cold, tokens, tokens_per_second AS tokensPerSecond,
              prompt_per_second AS promptPerSecond, load_ms AS loadMs, total_ms AS totalMs, protocol, details
         FROM benchmarks ORDER BY id DESC`,
    )
    .all() as (Omit<BenchmarkResult, "cold" | "details"> & { cold: number; details: string | null })[];
  return rows.map((r) => ({ ...r, cold: r.cold === 1, details: (parseJson(r.details) as BenchmarkDetails | undefined) ?? null }));
}

export function clearBenchmarks() {
  db().exec("DELETE FROM benchmarks");
}

// The engines the user added or edited (the built-in Ollama is assembled in lib/engines from these rows).
export type EngineRow = { id: string; name: string; kind: EngineKind; base_url: string; created_at: number };

export function listEngineRows(): EngineRow[] {
  return db().prepare("SELECT id, name, kind, base_url, created_at FROM engines ORDER BY created_at, id").all() as EngineRow[];
}

export function getEngineRow(id: string): EngineRow | undefined {
  return db().prepare("SELECT id, name, kind, base_url, created_at FROM engines WHERE id = ?").get(id) as EngineRow | undefined;
}

// Inserts the engine, or updates its name and URL when a row with this id exists (editing the built-in Ollama).
export function saveEngineRow(row: Omit<EngineRow, "created_at">) {
  db()
    .prepare(
      `INSERT INTO engines (id, name, kind, base_url, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, base_url = excluded.base_url`,
    )
    .run(row.id, row.name, row.kind, row.base_url, Date.now());
}

export function deleteEngineRow(id: string) {
  db().prepare("DELETE FROM engines WHERE id = ?").run(id);
}
