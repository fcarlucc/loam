// One "copy of the app" for the test in migrations.test.mjs: opens the database at the starting gun and brings it
// up to date, as lib/db.ts does.
//   node migrate-child.mjs <database> <start at, ms>
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../../../lib/migrations.ts";

const [file, startAt] = process.argv.slice(2);
while (Date.now() < Number(startAt)); // spin: every child starts in the same millisecond
const conn = new DatabaseSync(file, { timeout: 5000 });
migrate(conn);
await new Promise((resolve) => setTimeout(resolve, 100)); // stays open a moment, as the app does
conn.close();
