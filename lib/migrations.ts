import type { DatabaseSync } from "node:sqlite";

// The database schema, as numbered migrations. The file remembers the last one applied in SQLite's
// `user_version`; opening it runs the ones after that, in order, each in a transaction together with its
// version number: a migration either happened or it didn't.
//
// To change the schema, add a migration at the end of MIGRATIONS with the next number. Never edit one that
// has shipped: databases that ran it won't run it again. Each new migration gets a test that starts from a
// database at the version before it (tests/unit/migrations.test.mjs).

export type Migration = {
  version: number;
  name: string;
  up(conn: DatabaseSync): void;
  // The baseline only: it manages its own transactions (see below).
  ownTransactions?: boolean;
};

export const MIGRATIONS: Migration[] = [
  // Everything up to the day migrations got numbers. Databases from before that day carry no version, and may
  // be at any of the schemas the app has had, so this one step looks at what is there and adds what is missing
  // (hasColumn / addColumn). It can run on any of them, any number of times. It is frozen: nothing is added here.
  { version: 1, name: "baseline", up: baseline, ownTransactions: true },
  // How a benchmark was measured (PROTOCOL in lib/benchmark.ts): everything saved before this was protocol 1.
  // `details` is for what a protocol records beyond the columns there are, as JSON.
  {
    version: 2,
    name: "benchmark protocol",
    up: (conn) => conn.exec("ALTER TABLE benchmarks ADD COLUMN protocol INTEGER NOT NULL DEFAULT 1; ALTER TABLE benchmarks ADD COLUMN details TEXT"),
  },
  // The votes of the blind comparison, kept only if the user asks for it. Neither the question nor the answers.
  {
    version: 3,
    name: "arena votes",
    up: (conn) =>
      conn.exec(`
        CREATE TABLE arena_votes (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at INTEGER NOT NULL,
          engine_a   TEXT    NOT NULL,
          model_a    TEXT    NOT NULL,
          engine_b   TEXT    NOT NULL,
          model_b    TEXT    NOT NULL,
          vote       TEXT    NOT NULL CHECK (vote IN ('a', 'b', 'tie', 'bad'))
        );
      `),
  },
  // Chats kept at the top of the list, whatever their date.
  { version: 4, name: "pinned chats", up: (conn) => conn.exec("ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0") },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function schemaVersion(conn: DatabaseSync) {
  return (conn.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

// Runs `step` again while it fails only because another copy of the app is doing the same at the same moment.
// SQLite waits by itself for a lock (the connection's timeout), but not everywhere: where waiting could never end,
// it fails at once. `step` must be safe to run more than once.
function untilAlone(step: () => void, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return step();
    } catch (e) {
      const collision = /database is locked|duplicate column name/.test(e instanceof Error ? e.message : "");
      if (!collision || Date.now() > deadline) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + Math.random() * 30); // a pause: nothing here is async
    }
  }
}

// Settings of the connection, not of the file: they are set every time the database is opened.
export function configure(conn: DatabaseSync) {
  // The switch to WAL, on a new database, is one of the places where SQLite doesn't wait.
  untilAlone(() => conn.exec("PRAGMA journal_mode = WAL"));
  conn.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON; -- deleted rows are overwritten in the file, not just marked as free space
  `);
}

// Brings a database up to date. A database written by a newer version of the app is refused untouched:
// this version doesn't know what its tables mean.
export function migrate(conn: DatabaseSync, migrations: Migration[] = MIGRATIONS) {
  configure(conn);
  const latest = migrations[migrations.length - 1].version;
  const current = schemaVersion(conn);
  if (current > latest) {
    throw new Error(
      `This database was written by a newer version of Loam (schema ${current}, this version knows up to ${latest}). Update Loam to open it.`,
    );
  }
  for (const migration of migrations) {
    if (migration.version <= schemaVersion(conn)) continue;
    if (migration.ownTransactions) {
      // It looks at what is missing and then adds it: another copy of the app may add it in between.
      untilAlone(() => migration.up(conn));
      // Never back: another copy of the app may have run the next migrations meanwhile, and they would run twice.
      conn.exec("BEGIN IMMEDIATE");
      if (migration.version > schemaVersion(conn)) conn.exec(`PRAGMA user_version = ${migration.version}`);
      conn.exec("COMMIT");
      continue;
    }
    // IMMEDIATE takes the write lock first: two processes opening the same file can't both run the migration.
    conn.exec("BEGIN IMMEDIATE");
    try {
      // The other process may have run it while this one waited for the lock.
      if (migration.version > schemaVersion(conn)) {
        migration.up(conn);
        conn.exec(`PRAGMA user_version = ${migration.version}`);
      }
      conn.exec("COMMIT");
    } catch (e) {
      conn.exec("ROLLBACK");
      throw new Error(`Database migration ${migration.version} (${migration.name}) failed: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  }
}

function baseline(conn: DatabaseSync) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      title      TEXT    NOT NULL,
      model      TEXT    NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role       TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
      content    TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_chat_idx ON messages(chat_id, id);
    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  addColumn(conn, "chats", "settings", "TEXT"); // JSON ChatSettings
  addColumn(conn, "messages", "stats", "TEXT"); // JSON ReplyStats
  addColumn(conn, "messages", "thinking", "TEXT"); // what a reasoning model thought before the reply

  // Which model wrote each reply, for usage per model. Replies saved before this existed get the
  // chat's current model, the best guess available.
  if (!hasColumn(conn, "messages", "model")) {
    conn.exec("BEGIN");
    try {
      conn.exec("ALTER TABLE messages ADD COLUMN model TEXT");
      conn.exec(`UPDATE messages SET model = (SELECT model FROM chats WHERE chats.id = messages.chat_id) WHERE role = 'assistant'`);
      conn.exec("COMMIT");
    } catch (e) {
      conn.exec("ROLLBACK");
      throw e;
    }
  }
  conn.exec(`
    CREATE TABLE IF NOT EXISTS benchmarks (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      model             TEXT    NOT NULL,
      created_at        INTEGER NOT NULL,
      cold              INTEGER NOT NULL, -- 1 if the model was unloaded first, so load time is included
      tokens            INTEGER NOT NULL,
      tokens_per_second REAL    NOT NULL,
      prompt_per_second REAL    NOT NULL,
      load_ms           INTEGER NOT NULL,
      total_ms          INTEGER NOT NULL
    );
  `);

  // A conversation is a tree: each message points to the one it follows, so an edited message or a
  // regenerated reply is a sibling (a "version"). chats.leaf_id is the last message of the branch on screen.
  // Columns and backfill go in one transaction, so a failure can't leave half-migrated chats behind.
  if (!hasColumn(conn, "messages", "parent_id")) {
    conn.exec("BEGIN");
    try {
      conn.exec("ALTER TABLE messages ADD COLUMN parent_id INTEGER REFERENCES messages(id) ON DELETE CASCADE");
      conn.exec("ALTER TABLE chats ADD COLUMN leaf_id INTEGER");
      // Chats saved so far are linear: every message follows the previous one.
      conn.exec(`UPDATE messages SET parent_id =
        (SELECT MAX(p.id) FROM messages p WHERE p.chat_id = messages.chat_id AND p.id < messages.id)`);
      conn.exec("UPDATE chats SET leaf_id = (SELECT MAX(id) FROM messages WHERE chat_id = chats.id)");
      conn.exec("COMMIT");
    } catch (e) {
      conn.exec("ROLLBACK");
      throw e;
    }
  }
  conn.exec("CREATE INDEX IF NOT EXISTS messages_parent_idx ON messages(parent_id)");

  // A chat can be branched off another one (see branchChat): it starts with a copy of the branch it came
  // from. branch_of is that chat, cleared when it is deleted; copied marks the copied messages, so usage
  // counts each reply once, in the chat where it was written.
  addColumn(conn, "chats", "branch_of", "INTEGER REFERENCES chats(id) ON DELETE SET NULL");
  addColumn(conn, "messages", "copied", "INTEGER NOT NULL DEFAULT 0");

  // Files attached to user messages, kept with the chat and deleted with it. Text files keep their text,
  // images their bytes (already resized by the page). Not part of the search index.
  conn.exec(`
    CREATE TABLE IF NOT EXISTS attachments (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      name       TEXT    NOT NULL,
      type       TEXT    NOT NULL, -- MIME type
      kind       TEXT    NOT NULL CHECK (kind IN ('text', 'image')),
      size       INTEGER NOT NULL, -- bytes
      text       TEXT,
      data       BLOB,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attachments_message_idx ON attachments(message_id);
  `);

  // Full-text index over message text for search, kept in sync by triggers (cascade deletes included).
  // Accents are ignored, so "cafe" finds "café".
  const hasIndex = conn.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages_fts'").get();
  conn.exec("BEGIN");
  try {
    conn.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content, content = 'messages', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts (rowid, content) VALUES (new.id, new.content);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
      END;
      CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF content ON messages BEGIN
        INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
        INSERT INTO messages_fts (rowid, content) VALUES (new.id, new.content);
      END;
    `);
    if (!hasIndex) conn.exec("INSERT INTO messages_fts (messages_fts) VALUES ('rebuild')"); // index existing messages
    conn.exec("COMMIT");
  } catch (e) {
    conn.exec("ROLLBACK");
    throw e;
  }

  // The engines the user added (see lib/engines): Ollama through its own API, or an OpenAI-compatible server.
  // The built-in Ollama has no row unless it was edited (then its row carries the same id, "ollama").
  conn.exec(`
    CREATE TABLE IF NOT EXISTS engines (
      id         TEXT    PRIMARY KEY,
      name       TEXT    NOT NULL,
      kind       TEXT    NOT NULL CHECK (kind IN ('ollama', 'openai')),
      base_url   TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // Which engine a chat was last continued with, and which one wrote each reply. Everything saved before
  // engines existed came from Ollama, the only engine there was: the column default says so, and replies
  // are backfilled in the same transaction as the column, so nothing is left half-migrated.
  addColumn(conn, "chats", "engine", "TEXT NOT NULL DEFAULT 'ollama'");
  if (!hasColumn(conn, "messages", "engine")) {
    conn.exec("BEGIN");
    try {
      conn.exec("ALTER TABLE messages ADD COLUMN engine TEXT");
      conn.exec("UPDATE messages SET engine = 'ollama' WHERE role = 'assistant'");
      conn.exec("COMMIT");
    } catch (e) {
      conn.exec("ROLLBACK");
      throw e;
    }
  }
  addColumn(conn, "benchmarks", "engine", "TEXT NOT NULL DEFAULT 'ollama'");

  // A compacted chat (see lib/compact.ts): the summary of its branch up to and including this message,
  // which the model reads instead of those messages. Not part of the search index.
  addColumn(conn, "messages", "summary", "TEXT");
}

function hasColumn(conn: DatabaseSync, table: string, column: string) {
  const columns = conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((c) => c.name === column);
}

function addColumn(conn: DatabaseSync, table: string, column: string, type: string) {
  if (!hasColumn(conn, table, column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
