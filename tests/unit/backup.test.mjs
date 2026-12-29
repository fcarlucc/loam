// Backing up and restoring (lib/backup.ts): everything is in the file and comes back, and a file that isn't a sound
// backup changes nothing.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { BackupError, inspectBackup, restoreBackup, TABLES, writeBackup } from "../../lib/backup.ts";
import { migrate, SCHEMA_VERSION } from "../../lib/migrations.ts";

const dir = mkdtempSync(join(tmpdir(), "loam-backup-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = () => join(dir, `f${n++}.db`);
const rows = (db, sql) => db.prepare(sql).all().map((r) => ({ ...r }));
const contents = (db) => Object.fromEntries(TABLES.map((t) => [t, rows(db, `SELECT * FROM ${t} ORDER BY rowid`)]));

// What a restore makes of a backup's rows: the same, with every number moved past those used before.
const moved = (tables, by) => {
  const shift = (keys) => (row) => ({ ...row, ...Object.fromEntries(keys.map((k) => [k, row[k] === null ? null : row[k] + by])) });
  return { ...tables, chats: tables.chats.map(shift(["id", "branch_of", "leaf_id"])), messages: tables.messages.map(shift(["id", "chat_id", "parent_id"])), attachments: tables.attachments.map(shift(["id", "message_id"])) };
};

function database(fill = "") {
  const path = file();
  const db = new DatabaseSync(path);
  migrate(db);
  db.exec(fill);
  return { db, path };
}
const FULL = `
  INSERT INTO chats (id, title, model, created_at, updated_at, leaf_id, settings) VALUES (3, 'Zebrafish', 'm', 1, 50, 9, '{"temperature":1}');
  INSERT INTO chats (id, title, model, created_at, updated_at, branch_of) VALUES (2, 'Branch', 'm', 2, 40, 3);
  INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (7, 3, 'user', 'about zebrafish', 1);
  INSERT INTO messages (id, chat_id, parent_id, role, content, created_at, stats, thinking) VALUES (8, 3, 7, 'assistant', 'one', 2, '{}', 'hm'), (9, 3, 7, 'assistant', 'two', 3, NULL, NULL);
  INSERT INTO attachments (message_id, name, type, kind, size, data, created_at) VALUES (7, 'a.png', 'image/png', 'image', 3, x'00ff10', 1);
  INSERT INTO app_settings VALUES ('keep_alive', '60');
  INSERT INTO engines VALUES ('lm', 'LM Studio', 'openai', 'http://127.0.0.1:1234/v1', 1);
  INSERT INTO arena_votes (created_at, engine_a, model_a, engine_b, model_b, vote) VALUES (1, 'ollama', 'x', 'ollama', 'y', 'tie');
  INSERT INTO benchmarks (model, created_at, cold, tokens, tokens_per_second, prompt_per_second, load_ms, total_ms) VALUES ('m', 1, 0, 1, 1, 1, 1, 1);
`;
const OTHER = `
  INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (3, 'Aardvark', 'm', 1, 1);
  INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (7, 3, 'user', 'about aardvarks', 1);
`;

it("no table with the user's data is left out", () => {
  const { db } = database();
  const tables = rows(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'messages_fts%'").map((t) => t.name);
  assert.deepEqual([...TABLES].sort(), tables.sort());
  db.close();
});

describe("a backup", () => {
  it("holds everything, also what is still in the write-ahead log, and only its owner can read it", () => {
    const { db } = database(FULL);
    const backup = file();
    writeBackup(db, backup); // the database is open, and nothing was checkpointed
    if (process.platform !== "win32") assert.equal(statSync(backup).mode & 0o777, 0o600);
    const saved = new DatabaseSync(backup);
    assert.deepEqual(contents(saved), contents(db));
    saved.close();
    assert.throws(() => writeBackup(db, backup), /EEXIST/, "never over another file");
    db.close();
  });

  it("replaces what is there, search included, and leaves nothing of it in the file", () => {
    const { db } = database(FULL);
    const backup = file();
    writeBackup(db, backup);
    const target = database(OTHER);
    const summary = inspectBackup(backup);
    assert.deepEqual(summary, { chats: 2, messages: 3, attachments: 1, latest: 50, remoteEngines: 0 });
    restoreBackup(target.db, backup);
    assert.deepEqual(contents(target.db), moved(contents(db), 7)); // 7: the last message there was
    const found = (word) => rows(target.db, `SELECT rowid FROM messages_fts WHERE messages_fts MATCH '${word}'`).map((r) => r.rowid);
    assert.deepEqual(found("zebrafish"), [14]);
    assert.deepEqual(found("aardvarks"), []);
    assert.deepEqual(rows(target.db, "PRAGMA foreign_key_check"), []);
    // The connection is as it was: another change works, and cascades.
    assert.equal(target.db.prepare("DELETE FROM chats WHERE id = 3").run().changes, 0, "a number from before is nobody's");
    target.db.exec("DELETE FROM chats WHERE id = 10");
    assert.equal(rows(target.db, "SELECT * FROM messages").length, 0);
    target.db.close();
    assert.ok(!readFileSync(target.path).includes("aardvark"), "deleted means deleted");
    db.close();
  });

  it("can hold, and replace, a chat longer than SQLite follows", () => {
    const LONG = `INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Long', 'm', 1, 1);
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
      INSERT INTO messages (id, chat_id, parent_id, role, content, created_at) SELECT i, 1, nullif(i - 1, 0), 'user', 'x', 1 FROM n;`;
    const { db } = database(LONG);
    const backup = file();
    writeBackup(db, backup);
    assert.equal(inspectBackup(backup).messages, 5000);
    restoreBackup(db, backup);
    assert.deepEqual(rows(db, "SELECT count(*) AS n, count(parent_id) AS linked, min(id) AS first FROM messages"), [{ n: 5000, linked: 4999, first: 5001 }]);
    db.close();
  });

  it("of an earlier version is brought up to date first", () => {
    const old = file();
    const db = new DatabaseSync(old);
    db.exec(readFileSync(new URL("../e2e/fixtures/schema-before-engines.sql", import.meta.url), "utf8"));
    db.exec("INSERT INTO chats (id, title, model, created_at, updated_at) VALUES (1, 'Old', 'm', 1, 2)");
    db.close();
    assert.equal(inspectBackup(old).chats, 1);
    const target = database(OTHER);
    restoreBackup(target.db, old);
    assert.deepEqual(rows(target.db, "SELECT id, title, engine FROM chats"), [{ id: 8, title: "Old", engine: "ollama" }]);
    target.db.close();
  });

  it("can't bring in an engine the Engines panel would refuse, and says which are on another machine", () => {
    const { db, path } = database(`
      INSERT INTO engines VALUES ('far', 'Far', 'openai', 'http://10.0.0.9:1234/v1', 1), ('odd', 'Odd', 'openai', 'file:///etc/passwd', 1),
        ('creds', 'Creds', 'openai', 'http://a:b@localhost:1/v1', 1), ('ollama', 'Ollama', 'openai', 'http://localhost:1', 1), ('a b', 'Bad id', 'openai', 'http://localhost:1', 1);`);
    db.close();
    assert.equal(inspectBackup(path).remoteEngines, 2); // the odd one has no host at all
    const target = database();
    restoreBackup(target.db, path);
    assert.deepEqual(rows(target.db, "SELECT id FROM engines").map((e) => e.id), ["far"]);
    target.db.close();
  });
});

describe("a file that isn't a sound backup is refused", () => {
  const refused = (path, reason) => assert.throws(() => inspectBackup(path), (e) => e instanceof BackupError && reason.test(e.message));
  it("another file, an empty one, another program's database", () => {
    const text = file();
    writeFileSync(text, "not a database at all, only some text ".repeat(50));
    refused(text, /isn't a Loam backup/);
    const empty = file();
    writeFileSync(empty, "");
    refused(empty, /isn't a Loam backup/);
    const other = file();
    const db = new DatabaseSync(other);
    db.exec("CREATE TABLE chats (id INTEGER)");
    db.close();
    refused(other, /isn't a Loam backup/);
  });

  it("one from a newer Loam", () => {
    const { db, path } = database(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db.close();
    refused(path, /newer version of Loam/);
  });

  it("one with a view or a trigger of its own", () => {
    for (const extra of ["CREATE TRIGGER t AFTER INSERT ON chats BEGIN DELETE FROM chats; END", "CREATE VIEW v AS SELECT 1"]) {
      const { db, path } = database(extra);
      db.close();
      refused(path, /isn't a Loam backup/);
    }
  });

  it("one that was cut short, or whose messages go round in circles or refer to nothing", () => {
    const whole = database(FULL + `INSERT INTO attachments (message_id, name, type, kind, size, data, created_at) VALUES (7, 'b', 'image/png', 'image', 1, randomblob(400000), 1);`);
    const backup = file();
    writeBackup(whole.db, backup);
    whole.db.close();
    const cut = file();
    copyFileSync(backup, cut);
    writeFileSync(cut, readFileSync(backup).subarray(0, 200_000));
    refused(cut, /damaged/);
    for (const harm of ["UPDATE messages SET parent_id = 9 WHERE id = 7", "UPDATE messages SET parent_id = 7, chat_id = 2 WHERE id = 8", "UPDATE messages SET parent_id = 999 WHERE id = 9"]) {
      const { db, path } = database(FULL);
      db.exec("PRAGMA foreign_keys = OFF");
      db.exec(harm);
      db.close();
      refused(path, /damaged/);
    }
  });

  it("and a restore that fails halfway changes nothing", () => {
    const { db, path } = database(FULL);
    db.exec("DROP TABLE attachments"); // the last one to be copied
    db.close();
    const target = database(OTHER);
    const before = contents(target.db);
    assert.throws(() => restoreBackup(target.db, path));
    assert.deepEqual(contents(target.db), before);
    target.db.exec("DELETE FROM chats"); // and the connection still works
    target.db.close();
  });
});
