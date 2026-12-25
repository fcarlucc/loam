import { accessSync, closeSync, constants, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Where chats and settings are stored: the system's own folder for an app's data, unless LOAM_DATA_DIR names
// another one (OLLAMA_WRAP_DATA_DIR, the variable's first name, still works).
//
//   macOS    ~/Library/Application Support/Loam
//   Linux    $XDG_DATA_HOME/loam, which is ~/.local/share/loam unless set otherwise
//   Windows  %APPDATA%\Loam
//
// Earlier versions kept the database in the project's own data/ folder, as ollama-wrap.db. It is moved once,
// the first time this version starts (see openDatabase).
//
// What must hold whatever happens (two copies of the app starting at once, a crash halfway, a full disk):
//   - the chats are never in two halves: either the old file or the new one is complete;
//   - two copies of the app never end up writing to two different databases because of the move.

export const DB_FILE = "loam.db";
export const OLD_DB_FILE = "ollama-wrap.db";

type Env = Record<string, string | undefined>;

export function defaultDataDir(platform: string = process.platform, env: Env = process.env, home: string = os.homedir()) {
  if (platform === "darwin") return path.posix.join(home, "Library", "Application Support", "Loam");
  if (platform === "win32") return path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "Loam");
  // The XDG rule: a relative XDG_DATA_HOME is invalid and ignored.
  const base = env.XDG_DATA_HOME && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.posix.join(home, ".local", "share");
  return path.posix.join(base, "loam");
}

// The folder named in the environment, if any.
export const chosenDataDir = (env: Env = process.env) => env.LOAM_DATA_DIR || env.OLLAMA_WRAP_DATA_DIR || null;

type MoveOptions = {
  rename?: (from: string, to: string) => void; // fs.renameSync, replaceable in tests
  remove?: (file: string) => void; // fs.rmSync, replaceable in tests
  log?: (message: string) => void;
};

// Moves a database file, leaving either the old file or the new one complete, never half of each, and never
// replacing a database that is already at `to`. Returns false, with the old file as it was, when it can't be
// done safely: the caller then keeps using `from`. Call it with the lock held (see locked).
export function moveDatabase(from: string, to: string, { rename = renameSync, remove = rmSync, log = () => {} }: MoveOptions = {}): boolean {
  try {
    if (existsSync(to)) throw new Error("there is a database there already");
    // A link to a database kept elsewhere: the database is what moves. A link that moved could lead nowhere.
    from = realpathSync(from);
    // SQLite keeps recent changes in a second file (-wal). Fold them into the database, so that the one file
    // is all of it. Closing the last connection then removes the -wal and -shm files.
    const conn = new DatabaseSync(from, { timeout: 5000 });
    try {
      conn.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    } finally {
      conn.close();
    }
    // Still there? Then another program has the database open (the app is running twice): moving the file
    // under it could lose what it writes next.
    if (existsSync(`${from}-wal`) || existsSync(`${from}-shm`)) {
      log(`The database at ${from} is in use by another program: it stays where it is for now.`);
      return false;
    }
    mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    // Side files of a database that was deleted from there. SQLite would take them for changes to the one that
    // arrives, and replace its contents with theirs. Without their database they are of no use.
    for (const suffix of ["-wal", "-shm"]) rmSync(`${to}${suffix}`, { force: true });
    try {
      rename(from, to); // on one disk this is a single step
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    }
    // Another disk: copy, check the copy, put it in place, and only then remove the original.
    const part = `${to}.part`;
    // What an interrupted copy left behind, and the side files SQLite leaves when the copy is read.
    const tidy = () => [`${part}-wal`, `${part}-shm`].forEach((f) => rmSync(f, { force: true }));
    try {
      rmSync(part, { force: true });
      tidy();
      copyFileSync(from, part);
      if (statSync(part).size !== statSync(from).size) throw new Error("the copy is incomplete");
      const copy = new DatabaseSync(part, { timeout: 5000 });
      try {
        const check = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
        if (check.integrity_check !== "ok") throw new Error("the copy is damaged");
      } finally {
        copy.close();
      }
      tidy();
      // On the disk for good before the original goes: a power cut must not find neither of the two.
      flush(part);
      if (existsSync(to)) throw new Error("there is a database there already");
      renameSync(part, to);
      try {
        flush(path.dirname(to)); // the new name too, where the system can
      } catch {}
    } catch (inner) {
      rmSync(part, { force: true });
      tidy();
      throw inner;
    }
    // From here on the new file is the database: whatever happens next, the move has happened. An original
    // that can't be removed must not send the app back to it, or the next start would open the copy and
    // the chats written meanwhile would seem lost.
    try {
      remove(from);
    } catch (e) {
      log(`Your chats are now at ${to}, but the old copy at ${from} could not be removed (${e instanceof Error ? e.message : String(e)}): delete it yourself.`);
    }
    return true;
  } catch (e) {
    log(`Could not move the database from ${from} to ${to} (${e instanceof Error ? e.message : String(e)}): it stays where it is.`);
    return false;
  }
}

function flush(file: string) {
  const fd = openSync(file, statSync(file).isDirectory() ? "r" : "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const LOCK_FILE = "loam.lock";

// Runs `fn` while no other copy of the app is deciding where the database is. The lock is SQLite's own, on
// an empty file in the data folder: the system drops it when the program that holds it ends, however it ends,
// so a crash can't leave it locked. The file itself stays (removing it would let a waiting program and a new
// one both believe they hold it).
function locked<T>(dir: string, timeoutMs: number, fn: () => T): T {
  const lock = new DatabaseSync(path.join(dir, LOCK_FILE), { timeout: 5000 });
  try {
    lock.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(timeoutMs))}`);
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch {
      // Better no database than the wrong one: the caller fails, and the next request tries again.
      throw new Error("Another copy of Loam is moving the database to its new folder. Try again in a moment.");
    }
    try {
      return fn();
    } finally {
      try {
        lock.exec("ROLLBACK");
      } catch {}
    }
  } finally {
    lock.close();
  }
}

type OpenOptions = MoveOptions & { env?: Env; cwd?: string; platform?: string; home?: string; lockTimeoutMs?: number };

// Opens the database, in its folder (created if need be). A database still in an old place or under its old
// name is moved first; if that can't be done safely it is opened where it is, and the move is tried again
// at the next start.
export function openDatabase({
  env = process.env,
  cwd = process.cwd(),
  platform = process.platform,
  home = os.homedir(),
  lockTimeoutMs = 30_000,
  ...move
}: OpenOptions = {}) {
  const log = move.log ?? (() => {});
  const chosen = chosenDataDir(env);
  const dir = chosen ?? defaultDataDir(platform, env, home);
  // A new folder is for this user only.
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    accessSync(dir, constants.W_OK | constants.X_OK);
  } catch (e) {
    // SQLite would only say that it is "unable to open database file".
    throw new Error(`Loam can't write in its data folder, ${dir} (${(e as NodeJS.ErrnoException).code ?? "error"}). Check its permissions, or choose another one with LOAM_DATA_DIR.`);
  }
  const file = path.join(dir, DB_FILE);
  // Where a database from an earlier version may be: the same folder under the old name, and, when no folder
  // was chosen, the project's data/ folder (a chosen folder is used as it is).
  const oldDir = path.join(cwd, "data");
  const projectFile = path.join(oldDir, OLD_DB_FILE);
  const sources = [path.join(dir, OLD_DB_FILE), ...(chosen ? [] : [projectFile])];
  const open = (f: string) => ({ dir: path.dirname(f), file: f, conn: new DatabaseSync(f, { timeout: 5000 }) });

  // The usual start: the database is in place. A file only ever appears there whole (a rename), so there is
  // nothing to wait for.
  if (existsSync(file)) {
    const leftover = sources.find((f) => existsSync(f));
    if (leftover) log(`An earlier copy of your chats is still at ${leftover}. Loam uses ${file}: delete the old one once you are sure.`);
    return open(file);
  }
  // A new install: nothing to move.
  if (!sources.some((f) => existsSync(f))) return open(file);

  return locked(dir, lockTimeoutMs, () => {
    // Another copy of the app may have moved it while this one waited for the lock.
    if (existsSync(file)) return open(file);
    const source = sources.find((f) => existsSync(f));
    if (!source) return open(file);
    if (moveDatabase(source, file, move)) {
      if (source === projectFile) {
        log(`Your chats moved from ${oldDir} to ${dir}.`);
        try {
          writeFileSync(path.join(oldDir, "MOVED.txt"), `Loam now keeps your chats and settings in:\n\n${dir}\n\nThis folder is no longer used and can be deleted.\n`);
        } catch {}
      }
      return open(file);
    }
    // Not moved. If the old file is gone all the same (something else took it away), opening its path would
    // create an empty database there: the new place is the only one left.
    if (existsSync(file) || !existsSync(source)) return open(file);
    // Used where it is. It is opened, and its side files made to exist, before the lock is let go: the next
    // copy of the app to look then finds it in use, doesn't move it, and opens this same file.
    const kept = open(source);
    kept.conn.exec("PRAGMA journal_mode = WAL");
    kept.conn.prepare("SELECT count(*) FROM sqlite_master").get();
    return kept;
  });
}
