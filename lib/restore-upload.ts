import { randomUUID } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The backup being restored, while the page sends it. A backup can be far larger than a request may be (the guard in
// proxy.ts holds each one in memory, up to 10 MB), so it arrives in pieces and is put together in a temporary folder
// only this user can open. One at a time: starting another drops the one before.
export const PIECE_BYTES = 8 * 1024 * 1024;

type Upload = { id: string; dir: string; file: string; size: number; checked: boolean };
const g = globalThis as unknown as { __restoreUpload?: Upload | null; __restoreCleanup?: boolean };

export function startUpload(): Upload {
  dropUpload();
  if (!g.__restoreCleanup) {
    g.__restoreCleanup = true;
    process.on("exit", dropUpload); // it holds chats: it must not outlive the app
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), "loam-restore-"));
  const file = path.join(dir, "backup.db");
  writeFileSync(file, "", { mode: 0o600 });
  return (g.__restoreUpload = { id: randomUUID(), dir, file, size: 0, checked: false });
}

export const getUpload = (id: string) => (g.__restoreUpload?.id === id ? g.__restoreUpload : undefined);

export function addPiece(upload: Upload, piece: Uint8Array) {
  appendFileSync(upload.file, piece);
  upload.size += piece.length;
}

export function dropUpload() {
  if (g.__restoreUpload) rmSync(g.__restoreUpload.dir, { recursive: true, force: true });
  g.__restoreUpload = null;
}
