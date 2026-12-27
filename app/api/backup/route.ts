import { createReadStream, mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { saveBackup } from "@/lib/db";
import { jsonError } from "@/lib/http";

// One file with every chat, its files and the settings, for the user to keep (see lib/backup.ts). A POST, not a link:
// no other page can start it, and the answer is only read by the app's own.
export async function POST() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "loam-backup-"));
  const drop = () => rmSync(dir, { recursive: true, force: true });
  try {
    const file = path.join(dir, "backup.db");
    saveBackup(file);
    const stream = createReadStream(file);
    stream.once("close", drop); // sent, or the page gave up
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: { "Content-Type": "application/octet-stream", "Content-Length": String(statSync(file).size), "Cache-Control": "no-store" },
    });
  } catch (e) {
    drop();
    console.error(e);
    return jsonError(`The backup could not be made (${e instanceof Error ? e.message : String(e)})`, 500);
  }
}
