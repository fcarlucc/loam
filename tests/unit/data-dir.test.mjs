// Where the database lives (lib/data-dir.ts), and how one from an earlier version is moved there: whole, once,
// and never when that could lose anything. Everything here happens in throwaway folders.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chosenDataDir, defaultDataDir, moveDatabase, openDatabase } from "../../lib/data-dir.ts";

const root = await mkdtemp(join(tmpdir(), "loam-data-dir-"));
after(() => rm(root, { recursive: true, force: true }));
let n = 0;
// A pretend computer: a home folder and a project folder (where older versions kept data/).
function machine() {
  const base = join(root, `m${n++}`);
  const home = join(base, "home");
  const cwd = join(base, "project");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(cwd, "data"), { recursive: true });
  return { home, cwd, oldFile: join(cwd, "data", "ollama-wrap.db"), platform: "linux", newDir: join(home, ".local", "share", "loam") };
}
// One start of the app: where it found (or put) the database. `keep` leaves the connection open, like a running app.
function prepare(m, { keep = false, ...extra } = {}) {
  const { dir, file, conn } = openDatabase({ env: {}, cwd: m.cwd, home: m.home, platform: m.platform, ...extra });
  if (keep) return { dir, file, conn };
  conn.close();
  return { dir, file };
}
const exdev = () => {
  throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
};
// What is in a folder, apart from the lock file a move leaves there.
const contents = (dir) => readdirSync(dir).filter((f) => !f.startsWith("loam.lock")).sort();

// A database with `rows` messages, written the way the app does (write-ahead log).
function write(file, rows) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, content TEXT)");
  const insert = db.prepare("INSERT INTO messages (content) VALUES (?)");
  for (let i = 0; i < rows; i++) insert.run(`message ${i} ${"x".repeat(200)}`);
  return db;
}
function count(file) {
  const db = new DatabaseSync(file); // not read-only: closing then removes SQLite's side files, as the app's close does
  try {
    return db.prepare("SELECT count(*) AS n FROM messages").get().n;
  } finally {
    db.close();
  }
}

test("each system has its own folder for app data", () => {
  assert.equal(defaultDataDir("darwin", {}, "/Users/ada"), "/Users/ada/Library/Application Support/Loam");
  assert.equal(defaultDataDir("linux", {}, "/home/ada"), "/home/ada/.local/share/loam");
  assert.equal(defaultDataDir("linux", { XDG_DATA_HOME: "/data/ada" }, "/home/ada"), "/data/ada/loam");
  assert.equal(defaultDataDir("linux", { XDG_DATA_HOME: "relative/path" }, "/home/ada"), "/home/ada/.local/share/loam", "a relative XDG_DATA_HOME is ignored");
  assert.equal(defaultDataDir("win32", { APPDATA: "C:\\Users\\ada\\AppData\\Roaming" }, "C:\\Users\\ada"), "C:\\Users\\ada\\AppData\\Roaming\\Loam");
  assert.equal(defaultDataDir("win32", {}, "C:\\Users\\ada"), "C:\\Users\\ada\\AppData\\Roaming\\Loam");
});

test("LOAM_DATA_DIR chooses the folder, and the variable's old name still works", () => {
  assert.equal(chosenDataDir({}), null);
  assert.equal(chosenDataDir({ LOAM_DATA_DIR: "/a" }), "/a");
  assert.equal(chosenDataDir({ OLLAMA_WRAP_DATA_DIR: "/b" }), "/b");
  assert.equal(chosenDataDir({ LOAM_DATA_DIR: "/a", OLLAMA_WRAP_DATA_DIR: "/b" }), "/a");
  assert.equal(chosenDataDir({ LOAM_DATA_DIR: "" }), null);
});

test("a new install starts in the system's folder, which only this user can open", () => {
  const m = machine();
  const { dir, file } = prepare(m);
  assert.equal(dir, m.newDir);
  assert.equal(file, join(m.newDir, "loam.db"));
  if (process.platform !== "win32") assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(dir), ["loam.db"], "no lock file: there was nothing to move");
  assert.deepEqual(readdirSync(join(m.cwd, "data")), [], "nothing is written to the project folder");
});

test("the database of an earlier version is moved, with what was still in its write-ahead log", () => {
  const m = machine();
  // As after a crash: the last changes are only in the -wal file. A live copy of the three files gives that.
  const live = join(root, `live-${n++}.db`);
  const db = write(live, 500);
  for (const suffix of ["", "-wal", "-shm"]) copyFileSync(live + suffix, m.oldFile + suffix);
  db.close();
  assert.ok(statSync(`${m.oldFile}-wal`).size > 0, "the fixture has changes in its write-ahead log");

  const logs = [];
  const { dir, file } = prepare(m, { log: (l) => logs.push(l) });
  assert.equal(file, join(m.newDir, "loam.db"));
  assert.equal(count(file), 500, "every message arrived");
  assert.deepEqual(readdirSync(join(m.cwd, "data")), ["MOVED.txt"], "nothing of the database is left behind");
  assert.deepEqual(contents(dir), ["loam.db"]);
  assert.ok(readFileSync(join(m.cwd, "data", "MOVED.txt"), "utf8").includes(dir));
  assert.match(logs.join("\n"), /Your chats moved from/);

  // The next start finds it in place and moves nothing.
  const again = prepare(m, { log: (l) => logs.push(l) });
  assert.equal(again.file, file);
  assert.equal(logs.length, 1);
});

test("a database that is open in another program is not moved, and is used where it is", () => {
  const m = machine();
  const other = write(m.oldFile, 20); // the app, still running from before
  const logs = [];
  const first = prepare(m, { log: (l) => logs.push(l) });
  assert.equal(first.file, m.oldFile);
  assert.equal(first.dir, join(m.cwd, "data"));
  assert.match(logs.join("\n"), /in use by another program/);
  assert.equal(existsSync(join(m.newDir, "loam.db")), false);
  assert.equal(count(m.oldFile), 20, "it was opened where it is");
  other.prepare("INSERT INTO messages (content) VALUES ('written meanwhile')").run();
  other.close();

  // Once it is closed, the next start moves it, with what was written meanwhile.
  const second = prepare(m);
  assert.equal(second.file, join(m.newDir, "loam.db"));
  assert.equal(count(second.file), 21);
});

test("a database already in the new place wins: the old one is left alone", () => {
  const m = machine();
  write(m.oldFile, 3).close();
  mkdirSync(m.newDir, { recursive: true });
  write(join(m.newDir, "loam.db"), 7).close();
  const { file } = prepare(m);
  assert.equal(count(file), 7);
  assert.equal(count(m.oldFile), 3);
});

test("a chosen folder is used as it is: nothing is moved in from the project", () => {
  const m = machine();
  write(m.oldFile, 3).close();
  const chosen = join(m.home, "elsewhere");
  for (const env of [{ LOAM_DATA_DIR: chosen }, { OLLAMA_WRAP_DATA_DIR: chosen }]) {
    const { dir, file } = prepare(m, { env });
    assert.equal(dir, chosen);
    assert.equal(file, join(chosen, "loam.db"));
    assert.deepEqual(readdirSync(chosen), ["loam.db"], "a new, empty database");
  }
  assert.equal(count(m.oldFile), 3);
  assert.equal(existsSync(join(m.newDir)), false);
});

test("in a chosen folder, a database under the old name gets the new one", () => {
  const m = machine();
  const chosen = join(m.home, "mine");
  mkdirSync(chosen);
  write(join(chosen, "ollama-wrap.db"), 9).close();
  const { file } = prepare(m, { env: { LOAM_DATA_DIR: chosen } });
  assert.equal(file, join(chosen, "loam.db"));
  assert.equal(count(file), 9);
  assert.deepEqual(contents(chosen), ["loam.db"]);
});

test("across disks the database is copied, checked, and only then removed from the old place", () => {
  const m = machine();
  write(m.oldFile, 300).close();
  const { file } = prepare(m, { rename: exdev });
  assert.equal(file, join(m.newDir, "loam.db"));
  assert.equal(count(file), 300);
  assert.deepEqual(contents(m.newDir), ["loam.db"], "no partial copy is left");
  assert.deepEqual(readdirSync(join(m.cwd, "data")), ["MOVED.txt"]);
});

test("if the move fails, the database stays whole where it was", () => {
  const m = machine();
  write(m.oldFile, 12).close();
  const logs = [];
  const broken = () => {
    throw Object.assign(new Error("permission denied"), { code: "EACCES" });
  };
  const { file } = prepare(m, { rename: broken, log: (l) => logs.push(l) });
  assert.equal(file, m.oldFile);
  assert.equal(count(m.oldFile), 12);
  assert.deepEqual(contents(m.newDir), []);
  assert.match(logs.join("\n"), /Could not move the database/);
});

test("a copy that turns out damaged is thrown away, and the original kept", () => {
  const m = machine();
  write(m.oldFile, 300).close();
  const to = join(m.newDir, "loam.db");
  const size = statSync(m.oldFile).size;
  // The disk goes bad between the checkpoint and the copy: what gets copied isn't a database any more.
  const damageThenExdev = (from) => {
    writeFileSync(from, Buffer.alloc(size, 7));
    exdev();
  };
  const logs = [];
  assert.equal(moveDatabase(m.oldFile, to, { rename: damageThenExdev, log: (l) => logs.push(l) }), false);
  assert.match(logs.join("\n"), /Could not move the database/);
  assert.deepEqual(readdirSync(m.newDir), [], "nothing of the copy is left");
  assert.equal(statSync(m.oldFile).size, size, "the original file is still there");
});

// --- What a review of the first version found, and what two copies of the app starting at once could do.

test("across disks, an original that can't be removed doesn't send the app back to it", () => {
  const m = machine();
  write(m.oldFile, 40).close();
  const logs = [];
  const stuck = () => {
    throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
  };
  const first = prepare(m, { rename: exdev, remove: stuck, log: (l) => logs.push(l), keep: true });
  assert.equal(first.file, join(m.newDir, "loam.db"), "the copy is in place: it is the database from now on");
  assert.match(logs.join("\n"), /the old copy at .* could not be removed/);
  first.conn.prepare("INSERT INTO messages (content) VALUES ('written after the move')").run();
  first.conn.close();

  // The next start opens the same database, with what was written meanwhile, and says the old copy is there.
  const again = [];
  const second = prepare(m, { log: (l) => again.push(l) });
  assert.equal(second.file, first.file);
  assert.equal(count(second.file), 41);
  assert.equal(count(m.oldFile), 40, "the old copy is untouched");
  assert.match(again.join("\n"), /An earlier copy of your chats is still at/);
});

test("if the old file vanishes during the move, no empty database is created in its place", () => {
  const m = machine();
  write(m.oldFile, 15).close();
  // Another program takes the file to the new place at that very moment.
  const takenAway = (from, to) => {
    copyFileSync(from, to);
    rmSync(from);
    throw Object.assign(new Error("no such file or directory"), { code: "ENOENT" });
  };
  const { file } = prepare(m, { rename: takenAway });
  assert.equal(file, join(m.newDir, "loam.db"));
  assert.equal(count(file), 15);
  assert.equal(existsSync(m.oldFile), false, "nothing was recreated at the old path");
});

test("a database already at the destination is never replaced", () => {
  const m = machine();
  write(m.oldFile, 3).close();
  mkdirSync(m.newDir, { recursive: true });
  const to = join(m.newDir, "loam.db");
  write(to, 7).close();
  for (const options of [{}, { rename: exdev }]) {
    assert.equal(moveDatabase(m.oldFile, to, options), false);
    assert.equal(count(to), 7);
    assert.equal(count(m.oldFile), 3);
  }
});

test("what an interrupted copy left behind is cleared, and the move then succeeds", () => {
  const m = machine();
  write(m.oldFile, 120).close();
  mkdirSync(m.newDir, { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) writeFileSync(join(m.newDir, `loam.db.part${suffix}`), "half a copy");
  const { file } = prepare(m, { rename: exdev });
  assert.equal(count(file), 120);
  assert.deepEqual(contents(m.newDir), ["loam.db"]);
});

test("a copy of the app that can't move the database holds it open, so the next one uses the same file", () => {
  const m = machine();
  write(m.oldFile, 5).close();
  const broken = () => {
    throw Object.assign(new Error("permission denied"), { code: "EACCES" });
  };
  const first = prepare(m, { rename: broken, keep: true }); // falls back to the old place, and stays open
  assert.equal(first.file, m.oldFile);
  const second = prepare(m, { keep: true }); // could move it, but must not: the first one is using it
  assert.equal(second.file, m.oldFile);
  first.conn.prepare("INSERT INTO messages (content) VALUES ('from the first')").run();
  second.conn.prepare("INSERT INTO messages (content) VALUES ('from the second')").run();
  first.conn.close();
  second.conn.close();
  assert.equal(count(m.oldFile), 7, "both wrote to the one database");
  assert.equal(existsSync(join(m.newDir, "loam.db")), false);
});

test("while another copy of the app is moving the database, this one waits, then fails rather than guess", () => {
  const m = machine();
  write(m.oldFile, 5).close();
  mkdirSync(m.newDir, { recursive: true });
  const holder = new DatabaseSync(join(m.newDir, "loam.lock"));
  holder.exec("BEGIN EXCLUSIVE"); // the other copy, in the middle of its move
  const started = Date.now();
  assert.throws(() => prepare(m, { lockTimeoutMs: 300 }), /Another copy of Loam is moving the database/);
  assert.ok(Date.now() - started >= 250, "it waited for the lock first");
  assert.deepEqual(contents(m.newDir), [], "no database was created");
  assert.equal(count(m.oldFile), 5);
  holder.exec("ROLLBACK");
  holder.close();
  assert.equal(prepare(m).file, join(m.newDir, "loam.db"), "once the lock is free the move goes through");
});

// The way to lose every chat: an empty loam.db keeps the old database from being moved, so the user deletes it, but
// not the -wal beside it that a killed app left.
test("the side files of a deleted database don't overwrite the one that is moved there", () => {
  for (const options of [{}, { rename: exdev }]) {
    const m = machine();
    write(m.oldFile, 800).close();
    mkdirSync(m.newDir, { recursive: true });
    const live = join(root, `live-${n++}.db`);
    const db = write(live, 1);
    for (const suffix of ["-wal", "-shm"]) copyFileSync(live + suffix, join(m.newDir, `loam.db${suffix}`));
    db.close();
    const { file } = prepare(m, options);
    assert.equal(file, join(m.newDir, "loam.db"));
    assert.equal(count(file), 800, "every message is there");
  }
});

test("a link to a database kept elsewhere: the database is moved, not the link", { skip: process.platform === "win32" }, () => {
  const m = machine();
  const real = join(m.cwd, "kept-here.db");
  write(real, 30).close();
  symlinkSync("../kept-here.db", m.oldFile);
  const { file } = prepare(m);
  assert.equal(file, join(m.newDir, "loam.db"));
  assert.equal(count(file), 30);
  assert.equal(prepare(m).file, file, "and the next start finds it there");
});

test("a data folder that can't be written is named, and the old database stays as it is", { skip: process.platform === "win32" || process.getuid() === 0 }, () => {
  const m = machine();
  write(m.oldFile, 5).close();
  mkdirSync(m.newDir, { recursive: true });
  chmodSync(m.newDir, 0o500);
  try {
    assert.throws(() => prepare(m), (e) => e.message.includes(m.newDir) && /can't write/.test(e.message));
  } finally {
    chmodSync(m.newDir, 0o700);
  }
  assert.equal(count(m.oldFile), 5);
  assert.equal(count(prepare(m).file), 5, "and it moves once the folder can be written");
});

// Several copies of the app started in the same millisecond, each as its own process.
const CHILD = fileURLToPath(new URL("./helpers/open-database-child.mjs", import.meta.url));
function startTogether(m, mode, copies) {
  const startAt = Date.now() + 700;
  return Promise.all(
    Array.from({ length: copies }, () => {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", CHILD, m.home, m.cwd, String(startAt), mode]);
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("exit", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`a copy of the app failed (${code}):\n${err}`))));
      });
    }),
  );
}

for (const mode of ["same-disk", "exdev"]) {
  test(`eight copies of the app starting at once all end up on the one database (${mode === "exdev" ? "across disks" : "one disk"})`, { timeout: 120_000 }, async () => {
    for (let round = 0; round < 5; round++) {
      const m = machine();
      write(m.oldFile, 3000).close();
      const files = await startTogether(m, mode, 8);
      assert.deepEqual([...new Set(files)], [join(m.newDir, "loam.db")], `round ${round}: every copy opened the same file`);
      assert.equal(count(join(m.newDir, "loam.db")), 3008, `round ${round}: the old rows and one from each copy`);
      assert.deepEqual(contents(m.newDir), ["loam.db"], `round ${round}: nothing else in the new folder`);
      assert.deepEqual(readdirSync(join(m.cwd, "data")), ["MOVED.txt"], `round ${round}: nothing of the database in the old folder`);
    }
  });
}
