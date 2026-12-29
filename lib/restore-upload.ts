import { randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempFolder } from "./temp-folder";

// The backup being restored, while the page sends it. A backup can be far larger than a request may be (the guard in
// proxy.ts holds each one in memory, up to 10 MB), so it arrives in pieces and is put together in a temporary folder
// only this user can open. One at a time: starting another drops the one before, and so does leaving it there.
export const PIECE_BYTES = 8 * 1024 * 1024;
const FORGET_AFTER_MS = 15 * 60_000;

type Upload = { id: string; drop: () => void; file: string; size: number; checked: boolean; timer?: ReturnType<typeof setTimeout> };
const g = globalThis as unknown as { __restoreUpload?: Upload | null };

function keep(upload: Upload) {
  clearTimeout(upload.timer);
  upload.timer = setTimeout(() => g.__restoreUpload === upload && dropUpload(), FORGET_AFTER_MS);
  upload.timer.unref();
  return upload;
}

export function startUpload(): Upload {
  dropUpload();
  const { dir, drop } = tempFolder("loam-restore-");
  const file = path.join(dir, "backup.db");
  writeFileSync(file, "", { mode: 0o600 });
  return keep((g.__restoreUpload = { id: randomUUID(), drop, file, size: 0, checked: false }));
}

export const getUpload = (id: string) => (g.__restoreUpload?.id === id ? keep(g.__restoreUpload) : undefined);

export function addPiece(upload: Upload, piece: Uint8Array) {
  appendFileSync(upload.file, piece);
  upload.size += piece.length;
}

export function dropUpload() {
  clearTimeout(g.__restoreUpload?.timer);
  g.__restoreUpload?.drop();
  g.__restoreUpload = null;
}
