// One "copy of the app" for the concurrency tests in data-dir.test.mjs: waits for the starting gun, opens the
// database like the app does, writes one row, and says which file it ended up with.
//   node open-database-child.mjs <home> <cwd> <start at, ms> <exdev|same-disk>
import { openDatabase } from "../../../lib/data-dir.ts";

const [home, cwd, startAt, mode] = process.argv.slice(2);
const exdev = () => {
  throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
};
while (Date.now() < Number(startAt)); // spin: every child starts in the same millisecond
const { file, conn } = openDatabase({ env: {}, cwd, home, platform: "linux", ...(mode === "exdev" ? { rename: exdev } : {}) });
conn.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000");
conn.prepare("INSERT INTO messages (content) VALUES (?)").run(`written by ${process.pid}`);
// Stay open a moment, as the app does: a later copy must find the database in use, not move it away.
await new Promise((resolve) => setTimeout(resolve, 300));
conn.close();
console.log(file);
