import { chmodSync, closeSync, openSync, readSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isEngineId, isEngineKind, isLoopbackUrl, parseEngineName, parseEngineUrl, BUILTIN_OLLAMA_ID } from "./engines/presets.ts";
import { migrate, SCHEMA_VERSION, schemaVersion } from "./migrations.ts";

// A backup is one SQLite file holding everything in the database: chats, files, settings, engines, results. It is
// complete even if the app is in use while it is made, and has nothing of what was deleted.
//
// Restoring replaces what is in the database with what is in the file, in one transaction: it all happens or
// nothing does. The file came from outside, so it is checked first, and only rows are taken from it: the schema,
// its triggers and the search index are the app's own.

// Every table that holds the user's data, a table after those it refers to. A test keeps this list complete.
export const TABLES = ["engines", "app_settings", "benchmarks", "arena_votes", "chats", "messages", "attachments"];

export class BackupError extends Error {}

export type BackupSummary = {
  chats: number;
  messages: number;
  attachments: number;
  latest: number | null; // when the most recent chat was last used
  remoteEngines: number; // engines on another machine: used only where those are allowed
};

// Writes a backup to `file`, which must not exist. Only this user can read it.
export function writeBackup(conn: DatabaseSync, file: string) {
  closeSync(openSync(file, "wx", 0o600)); // SQLite fills an empty file, and keeps its permissions
  chmodSync(file, 0o600);
  conn.prepare("VACUUM INTO ?").run(file);
}

const NOT_LOAM = "This file isn't a Loam backup.";
const DAMAGED = "This backup is damaged: nothing was changed.";

function isDatabase(file: string) {
  const start = Buffer.alloc(16);
  const fd = openSync(file, "r");
  try {
    readSync(fd, start, 0, 16, 0);
  } finally {
    closeSync(fd);
  }
  return start.toString("latin1") === "SQLite format 3\0";
}
const count = (conn: DatabaseSync, sql: string) => (conn.prepare(sql).get() as { n: number }).n;

// Checks a file that is said to be a backup, brings it up to date (it may come from an earlier Loam) and says what
// it holds. `file` is changed: give it a copy. Throws a BackupError the user can read.
export function inspectBackup(file: string): BackupSummary {
  if (!isDatabase(file)) throw new BackupError(NOT_LOAM);
  const conn = new DatabaseSync(file, { timeout: 5000 });
  try {
    let objects: { type: string; name: string }[];
    try {
      conn.exec("PRAGMA trusted_schema = OFF");
      objects = conn.prepare("SELECT type, name FROM sqlite_master").all() as typeof objects;
    } catch {
      throw new BackupError(DAMAGED); // cut short, usually
    }
    const tables = new Set(objects.filter((o) => o.type === "table").map((o) => o.name));
    // The tables every Loam has had since the first. A view or a trigger that Loam doesn't make has no reason to be there.
    if (!["chats", "messages", "app_settings"].every((t) => tables.has(t))) throw new BackupError(NOT_LOAM);
    if (objects.some((o) => o.type === "view" || (o.type === "trigger" && !/^messages_fts_(insert|delete|update)$/.test(o.name)))) throw new BackupError(NOT_LOAM);
    if (schemaVersion(conn) > SCHEMA_VERSION) throw new BackupError("This backup was made by a newer version of Loam. Update Loam to restore it.");
    const damaged = new BackupError(DAMAGED);
    try {
      const { integrity_check: result } = conn.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (result !== "ok") throw damaged;
      migrate(conn);
      if (conn.prepare("PRAGMA foreign_key_check").all().length) throw damaged;
      // A message comes after the one it follows, in the same chat. Anything else could send the app round in circles.
      if (count(conn, "SELECT count(*) AS n FROM messages m JOIN messages p ON p.id = m.parent_id WHERE p.id >= m.id OR p.chat_id != m.chat_id")) throw damaged;
    } catch (e) {
      throw e instanceof BackupError ? e : damaged;
    }
    const engines = conn.prepare("SELECT base_url FROM engines").all() as { base_url: string }[];
    return {
      chats: count(conn, "SELECT count(*) AS n FROM chats"),
      messages: count(conn, "SELECT count(*) AS n FROM messages"),
      attachments: count(conn, "SELECT count(*) AS n FROM attachments"),
      latest: (conn.prepare("SELECT max(updated_at) AS t FROM chats").get() as { t: number | null }).t,
      remoteEngines: engines.filter((e) => !isLoopbackUrl(e.base_url)).length,
    };
  } finally {
    conn.close();
  }
}

// Deleting a message deletes what follows it, one inside the other, and SQLite stops at a thousand: a longer chat could
// never be deleted. Apart from one another, they go with their chat.
export const UNLINK_MESSAGES = "UPDATE main.messages SET parent_id = NULL WHERE parent_id IS NOT NULL";

// The columns that say which chat, message or file something is.
const IDS: Record<string, string[]> = { chats: ["id", "branch_of", "leaf_id"], messages: ["id", "chat_id", "parent_id"], attachments: ["id", "message_id"] };

// Replaces everything in the database with what is in `file`, which inspectBackup has accepted. Chats, messages and files
// get numbers never used here before: a page still open on what was replaced finds nothing, instead of another chat that
// happens to have the same number.
export function restoreBackup(conn: DatabaseSync, file: string) {
  conn.prepare("ATTACH DATABASE ? AS incoming").run(file);
  try {
    conn.exec("BEGIN IMMEDIATE");
    try {
      conn.exec("PRAGMA defer_foreign_keys = ON"); // chats refer to one another
      const { last } = conn.prepare("SELECT coalesce(max(seq), 0) AS last FROM main.sqlite_sequence WHERE name IN ('chats', 'messages', 'attachments')").get() as { last: number };
      conn.exec(UNLINK_MESSAGES);
      for (const table of [...TABLES].reverse()) conn.exec(`DELETE FROM main.${table}`);
      for (const table of TABLES) {
        // By name: the columns of a database that has been through the versions may be in another order.
        const columns = (conn.prepare(`PRAGMA main.table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
        const values = columns.map((c) => (IDS[table]?.includes(c) ? `${c} + ${last}` : c));
        conn.exec(`INSERT INTO main.${table} (${columns.join(", ")}) SELECT ${values.join(", ")} FROM incoming.${table} ORDER BY rowid`);
      }
      // The rules for an engine are those of the Engines panel; one on another machine still needs ALLOW_REMOTE_ENGINES.
      const engines = conn.prepare("SELECT id, name, kind, base_url FROM main.engines").all() as Record<"id" | "name" | "kind" | "base_url", string>[];
      for (const e of engines) {
        const valid =
          isEngineId(e.id) && parseEngineName(e.name) && isEngineKind(e.kind) && !("error" in parseEngineUrl(e.base_url, true)) && (e.id !== BUILTIN_OLLAMA_ID || e.kind === "ollama");
        if (!valid) conn.prepare("DELETE FROM main.engines WHERE id = ?").run(e.id);
      }
      conn.exec("COMMIT");
    } catch (e) {
      conn.exec("ROLLBACK");
      throw e;
    }
  } finally {
    conn.exec("DETACH DATABASE incoming");
  }
  // What was replaced is gone from the files too, as when a chat is deleted.
  conn.exec("INSERT INTO messages_fts (messages_fts) VALUES ('optimize')");
  conn.exec("PRAGMA wal_checkpoint(TRUNCATE)");
}
