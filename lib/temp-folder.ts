import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Folders for files that hold the user's chats for a moment (a backup on its way out or in). Only this user can open
// them, and none outlives the app.
const g = globalThis as unknown as { __tempFolders?: Set<string> };

export function tempFolder(prefix: string) {
  if (!g.__tempFolders) {
    const folders = (g.__tempFolders = new Set());
    process.on("exit", () => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  }
  const folders = g.__tempFolders;
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  folders.add(dir);
  const drop = () => {
    rmSync(dir, { recursive: true, force: true });
    folders.delete(dir);
  };
  return { dir, drop };
}
