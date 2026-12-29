// The database schema as numbered migrations (lib/migrations.ts): every database the app has ever written
// opens with nothing lost, a migration runs once and all or nothing, and a newer database is left alone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MIGRATIONS, SCHEMA_VERSION, migrate, schemaVersion } from "../../lib/migrations.ts";

const BEFORE_ENGINES = readFileSync(new URL("../e2e/fixtures/schema-before-engines.sql", import.meta.url), "utf8");
// The very first schema the app had.
const FIRST = `
  CREATE TABLE chats (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, model TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), content TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX messages_chat_idx ON messages(chat_id, id);
  CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const dir = await mkdtemp(join(tmpdir(), "loam-migrations-"));
after(() => rm(dir, { recursive: true, force: true }));
let n = 0;
const file = () => join(dir, `db-${n++}.db`);
const open = (path = file()) => new DatabaseSync(path);
const plain = (rows) => rows.map((r) => ({ ...r }));
const all = (db, sql) => plain(db.prepare(sql).all());

// Every table, index and trigger with its columns: what "the same schema" means here.
function shape(db) {
  const objects = all(db, "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name");
  const columns = {};
  for (const { type, name } of objects) {
    if (type === "table") columns[name] = all(db, `PRAGMA table_info(${name})`).map((c) => `${c.name} ${c.type} ${c.notnull} ${c.dflt_value}`).sort();
  }
  return { objects: objects.map((o) => `${o.type} ${o.name}`), columns };
}

test("the migrations are numbered 1, 2, 3… with no gap", () => {
  assert.deepEqual(MIGRATIONS.map((m) => m.version), MIGRATIONS.map((_, i) => i + 1));
  assert.equal(SCHEMA_VERSION, MIGRATIONS.length);
});

test("a new database gets the whole schema and the latest version", () => {
  const db = open();
  migrate(db);
  assert.equal(schemaVersion(db), SCHEMA_VERSION);
  for (const table of ["chats", "messages", "attachments", "benchmarks", "engines", "app_settings", "messages_fts"]) {
    assert.ok(shape(db).objects.includes(`table ${table}`), table);
  }
  db.close();
});

test("the first database the app ever wrote is brought up to date with its chats intact", () => {
  const db = open();
  db.exec(FIRST);
  db.exec(`INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Old chat', 'llama3.2:3b', 1, 2)`);
  db.exec(`INSERT INTO messages (id, chat_id, role, content, created_at) VALUES
    (1, 1, 'user', 'What is a zebrafish?', 1), (2, 1, 'assistant', 'A small striped fish.', 2), (3, 1, 'user', 'Thanks', 3)`);
  db.exec(`INSERT INTO app_settings (key, value) VALUES ('keep_alive', '60')`);
  assert.equal(schemaVersion(db), 0);

  migrate(db);

  assert.equal(schemaVersion(db), SCHEMA_VERSION);
  assert.deepEqual(all(db, "SELECT id, title, model, engine, leaf_id FROM chats"), [{ id: 1, title: "Old chat", model: "llama3.2:3b", engine: "ollama", leaf_id: 3 }]);
  assert.deepEqual(all(db, "SELECT id, role, content, parent_id, model, engine, copied FROM messages ORDER BY id"), [
    { id: 1, role: "user", content: "What is a zebrafish?", parent_id: null, model: null, engine: null, copied: 0 },
    { id: 2, role: "assistant", content: "A small striped fish.", parent_id: 1, model: "llama3.2:3b", engine: "ollama", copied: 0 },
    { id: 3, role: "user", content: "Thanks", parent_id: 2, model: null, engine: null, copied: 0 },
  ]);
  assert.deepEqual(all(db, "SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'zebrafish'"), [{ rowid: 1 }], "old messages are searchable");
  assert.deepEqual(all(db, "SELECT * FROM app_settings"), [{ key: "keep_alive", value: "60" }]);
  db.close();
});

test("whatever schema a database started from, it ends with the same one", () => {
  const fresh = open();
  migrate(fresh);
  const first = open();
  first.exec(FIRST);
  migrate(first);
  const beforeEngines = open();
  beforeEngines.exec(BEFORE_ENGINES);
  migrate(beforeEngines);
  assert.deepEqual(shape(first), shape(fresh), "from the first schema");
  assert.deepEqual(shape(beforeEngines), shape(fresh), "from the schema before engines");
  for (const db of [fresh, first, beforeEngines]) db.close();
});

test("a database that was up to date before versions existed just gets its number", () => {
  const path = file();
  const baseline = MIGRATIONS.slice(0, 1); // what the schema was then
  let db = open(path);
  migrate(db, baseline);
  db.exec("PRAGMA user_version = 0"); // as every database was before this change
  db.exec(`INSERT INTO chats (id, title, model, created_at, updated_at, engine) VALUES (1, 'Kept', 'm', 1, 1, 'lmstudio')`);
  db.exec(`INSERT INTO messages (id, chat_id, role, content, created_at, model, engine, summary) VALUES (1, 1, 'assistant', 'hello', 1, 'm', 'lmstudio', 'sum')`);
  const before = { chats: all(db, "SELECT * FROM chats"), messages: all(db, "SELECT * FROM messages"), shape: shape(db) };
  db.close();

  db = open(path);
  migrate(db, baseline);
  assert.equal(schemaVersion(db), 1);
  assert.deepEqual({ chats: all(db, "SELECT * FROM chats"), messages: all(db, "SELECT * FROM messages"), shape: shape(db) }, before);
  db.close();
});

test("opening an up-to-date database runs no migration, and still sets up the connection", () => {
  const path = file();
  let db = open(path);
  let runs = 0;
  const counted = MIGRATIONS.map((m) => ({ ...m, up: (conn) => (runs++, m.up(conn)) }));
  migrate(db, counted);
  assert.equal(runs, MIGRATIONS.length);
  db.close();

  db = open(path);
  migrate(db, counted);
  assert.equal(runs, MIGRATIONS.length, "nothing ran again");
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.equal(db.prepare("PRAGMA secure_delete").get().secure_delete, 1);
  assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  db.close();
});

test("later migrations run in order, from where the file is", () => {
  const db = open();
  const ran = [];
  const step = (version) => ({ version, name: `step ${version}`, up: (conn) => (ran.push(version), conn.exec(`CREATE TABLE step_${version} (x)`)) });
  migrate(db, [...MIGRATIONS, step(SCHEMA_VERSION + 1)]);
  assert.deepEqual(ran, [SCHEMA_VERSION + 1]);
  migrate(db, [...MIGRATIONS, step(SCHEMA_VERSION + 1), step(SCHEMA_VERSION + 2), step(SCHEMA_VERSION + 3)]);
  assert.deepEqual(ran, [SCHEMA_VERSION + 1, SCHEMA_VERSION + 2, SCHEMA_VERSION + 3]);
  assert.equal(schemaVersion(db), SCHEMA_VERSION + 3);
  db.close();
});

test("a migration that fails leaves the database exactly as it was", () => {
  const db = open();
  migrate(db);
  db.exec(`INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Safe', 'm', 1, 1)`);
  const broken = {
    version: SCHEMA_VERSION + 1,
    name: "half done",
    up(conn) {
      conn.exec("CREATE TABLE half (x)");
      conn.exec("UPDATE chats SET title = 'Changed'");
      throw new Error("disk on fire");
    },
  };
  assert.throws(() => migrate(db, [...MIGRATIONS, broken]), /Database migration \d+ \(half done\) failed: disk on fire/);
  assert.equal(schemaVersion(db), SCHEMA_VERSION);
  assert.deepEqual(all(db, "SELECT title FROM chats"), [{ title: "Safe" }]);
  assert.deepEqual(all(db, "SELECT name FROM sqlite_master WHERE name = 'half'"), []);
  db.close();
});

test("a database from a newer version of the app is refused, untouched", () => {
  const db = open();
  migrate(db);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 5}`);
  db.exec("CREATE TABLE from_the_future (x)");
  const before = shape(db);
  assert.throws(() => migrate(db), /written by a newer version of Loam/);
  assert.equal(schemaVersion(db), SCHEMA_VERSION + 5);
  assert.deepEqual(shape(db), before);
  db.close();
});

test("2: benchmarks saved before protocols had a number are kept, as protocol 1", () => {
  const db = open();
  migrate(db, MIGRATIONS.slice(0, 1));
  db.exec("INSERT INTO benchmarks (engine, model, created_at, cold, tokens, tokens_per_second, prompt_per_second, load_ms, total_ms) VALUES ('ollama', 'm', 5, 0, 300, 41.5, 900, 12, 7000)");
  migrate(db, MIGRATIONS.slice(0, 2));
  assert.deepEqual(all(db, "SELECT model, created_at, tokens_per_second, prompt_per_second, protocol, details FROM benchmarks").map((r) => ({ ...r })), [
    { model: "m", created_at: 5, tokens_per_second: 41.5, prompt_per_second: 900, protocol: 1, details: null },
  ]);
  db.close();
});

test("a slow first migration never takes the version back past what another copy of the app has done", () => {
  const db = open();
  const meanwhile = [
    { version: 1, name: "slow", ownTransactions: true, up: (conn) => conn.exec("PRAGMA user_version = 2") }, // the other copy got here first
    { version: 2, name: "once", up: () => assert.fail("ran twice") },
  ];
  migrate(db, meanwhile);
  assert.equal(schemaVersion(db), 2);
  db.close();
});

// Each round starts from a database that doesn't exist yet, or from the first schema the app had.
const CHILD = fileURLToPath(new URL("./helpers/migrate-child.mjs", import.meta.url));
for (const [name, schema] of [["a new database", null], ["an old one", FIRST]]) {
  test(`eight copies of the app bringing ${name} up to date at the same moment all succeed`, { timeout: 120_000 }, async () => {
    for (let round = 0; round < 6; round++) {
      const folder = await mkdtemp(join(dir, "together-"));
      if (schema) {
        const old = open(join(folder, "loam.db"));
        old.exec(schema);
        old.close();
      }
      const startAt = Date.now() + 700;
      const errors = await Promise.all(
        Array.from({ length: 8 }, async () => {
          const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD, folder, String(startAt)], { stdio: ["ignore", "ignore", "pipe"] });
          let err = "";
          child.stderr.on("data", (d) => (err += d));
          const [code] = await once(child, "close");
          return code === 0 ? "" : err || `exit code ${code}`;
        }),
      );
      assert.deepEqual(errors.filter(Boolean), [], `round ${round}`);
      const db = open(join(folder, "loam.db"));
      assert.equal(schemaVersion(db), SCHEMA_VERSION);
      db.close();
    }
  });
}

test("3: the votes of the blind comparison get their table, with room for nothing else", () => {
  const db = open();
  migrate(db, MIGRATIONS.slice(0, 2));
  db.exec(`INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Kept', 'm', 1, 1)`);
  const before = all(db, "SELECT * FROM chats");
  migrate(db, MIGRATIONS.slice(0, 3));
  assert.equal(schemaVersion(db), 3);
  assert.deepEqual(all(db, "SELECT * FROM chats"), before);
  // Not the question, nor the answers: a column for them would have to be added here first.
  assert.deepEqual(all(db, "PRAGMA table_info(arena_votes)").map((c) => c.name), ["id", "created_at", "engine_a", "model_a", "engine_b", "model_b", "vote"]);
  const add = (vote) => db.prepare("INSERT INTO arena_votes (created_at, engine_a, model_a, engine_b, model_b, vote) VALUES (1, 'ollama', 'x', 'ollama', 'y', ?)").run(vote);
  for (const vote of ["a", "b", "tie", "bad"]) add(vote);
  assert.throws(() => add("c"), /CHECK constraint failed/);
  assert.throws(() => add(null), /NOT NULL constraint failed/);
  assert.equal(all(db, "SELECT * FROM arena_votes").length, 4);
  db.close();
});

test("4: the chats there are aren't pinned, and nothing else about them changes", () => {
  const db = open();
  migrate(db, MIGRATIONS.slice(0, 3));
  db.exec(`INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Kept', 'm', 1, 2)`);
  const before = all(db, "SELECT * FROM chats");
  migrate(db, MIGRATIONS.slice(0, 4));
  assert.equal(schemaVersion(db), 4);
  assert.deepEqual(all(db, "SELECT * FROM chats"), before.map((c) => ({ ...c, pinned: 0 })));
  db.close();
});
