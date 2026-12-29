"use client";

import { useEffect, useRef, useState } from "react";
import type { BackupSummary } from "@/lib/backup";
import { saveFile } from "@/lib/card-image";
import { XIcon } from "./icons";

const buttonClass = "self-start rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:border-accent disabled:opacity-40";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const message = (e: unknown) => (e instanceof Error ? e.message : "The app isn't answering");

async function call(path: string, init: RequestInit) {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
  return res;
}
const act = (id: string, action: string) =>
  call(`/api/restore/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).then((r) => r.json());

type Restore =
  | { step: "idle" }
  | { step: "reading"; progress: number }
  | { step: "confirm" | "restoring"; id: string; name: string; summary: BackupSummary }
  | { step: "done"; copy: string };

// One file with everything, to keep somewhere safe, and the way back from it.
export function BackupDialog({ chatCount, onClose }: { chatCount: number; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [restore, setRestore] = useState<Restore>({ step: "idle" });
  const [error, setError] = useState<string | null>(null);
  const uploadId = useRef<string | null>(null);
  const closed = useRef(false);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const drop = () => {
    if (uploadId.current) void fetch(`/api/restore/${uploadId.current}`, { method: "DELETE" }).catch(() => {});
    uploadId.current = null;
  };

  // The tab is closed halfway: the file already sent holds chats, and isn't to wait there for nothing.
  useEffect(() => {
    const leave = () => {
      if (uploadId.current) void fetch(`/api/restore/${uploadId.current}`, { method: "DELETE", keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);

  function close() {
    if (restore.step === "restoring") return;
    // Everything on the page came from the chats that were replaced.
    if (restore.step === "done") return window.location.reload();
    closed.current = true;
    drop();
    onClose();
  }

  async function backUp() {
    setSaving(true);
    setSaved(null);
    setError(null);
    try {
      const blob = await (await call("/api/backup", { method: "POST" })).blob();
      const now = new Date();
      const name = `loam-backup-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.db`;
      saveFile(blob, name);
      setSaved(name);
    } catch (e) {
      setError(message(e));
    }
    setSaving(false);
  }

  async function read(file: File) {
    setError(null);
    setSaved(null);
    setRestore({ step: "reading", progress: 0 });
    try {
      const { id, pieceBytes } = await (await call("/api/restore", { method: "POST" })).json();
      uploadId.current = id;
      for (let at = 0; at < file.size; at += pieceBytes) {
        if (closed.current) return drop();
        await call(`/api/restore/${id}`, { method: "PUT", headers: { "X-Offset": String(at) }, body: file.slice(at, at + pieceBytes) });
        setRestore({ step: "reading", progress: Math.min(1, (at + pieceBytes) / file.size) });
      }
      const { summary } = await act(id, "check");
      if (closed.current) return drop();
      setRestore({ step: "confirm", id, name: file.name, summary });
    } catch (e) {
      drop();
      setRestore({ step: "idle" });
      setError(message(e));
    }
  }

  async function confirm(r: Extract<Restore, { step: "confirm" | "restoring" }>) {
    setError(null);
    setRestore({ ...r, step: "restoring" });
    try {
      const { copy } = await act(r.id, "restore");
      uploadId.current = null;
      setRestore({ step: "done", copy });
    } catch (e) {
      setRestore({ ...r, step: "confirm" });
      setError(message(e));
    }
  }

  const summary = restore.step === "confirm" || restore.step === "restoring" ? restore.summary : null;
  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
      aria-labelledby="backup-title"
      className="m-auto max-h-[85vh] w-[min(94vw,32rem)] rounded-2xl border border-border surface-glossy p-0 text-fg backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-5 pr-2">
          <h2 id="backup-title" className="text-sm font-semibold">
            Back up and restore
          </h2>
          <button onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            <XIcon width={16} height={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-5 text-sm">
          {error && (
            <p role="alert" className="rounded-lg bg-surface-2 px-3 py-2 text-danger">
              {error}
            </p>
          )}
          {restore.step === "done" ? (
            <section role="status" className="flex flex-col gap-3">
              <p>The backup is restored.</p>
              <p className="text-muted">
                What was here before is kept in <span className="break-all font-mono text-xs text-fg">{restore.copy}</span>. It still holds every chat you
                had, also ones you delete from now on: delete the file once you don&apos;t need it.
              </p>
              <button autoFocus onClick={close} className="self-start rounded-lg bg-accent-grad px-3 py-1.5 font-medium text-accent-fg">
                Open my chats
              </button>
            </section>
          ) : (
            <>
              <section className="flex flex-col gap-2">
                <h3 className="font-medium">Back up</h3>
                <p className="text-muted">
                  Saves one file with every chat, its attachments and your settings. The file isn&apos;t encrypted: whoever has it can read your chats.
                </p>
                <button onClick={() => void backUp()} disabled={saving || restore.step !== "idle"} className={buttonClass}>
                  {saving ? "Backing up…" : "Back up…"}
                </button>
                {saved && (
                  <p role="status" className="text-ok">
                    Saved as {saved}
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-2">
                <h3 className="font-medium">Restore</h3>
                {summary && (restore.step === "confirm" || restore.step === "restoring") ? (
                  <div role="group" aria-label="Restore this backup?" className="flex flex-col gap-3 rounded-xl border border-border p-3">
                    <p>
                      <span className="break-all font-medium">{restore.name}</span> holds {plural(summary.chats, "chat")} with {plural(summary.messages, "message")}
                      {summary.attachments > 0 && ` and ${plural(summary.attachments, "file")}`}
                      {summary.latest !== null && `, the latest from ${new Date(summary.latest).toLocaleDateString("en-US", { dateStyle: "long" })}`}.
                    </p>
                    {summary.remoteEngines > 0 && (
                      <p className="text-danger">
                        It includes {plural(summary.remoteEngines, "engine")} on another machine. Loam uses {summary.remoteEngines === 1 ? "it" : "them"} only if you allow remote engines.
                      </p>
                    )}
                    <p className="text-muted">
                      It replaces {chatCount ? `the ${plural(chatCount, "chat")} you have now` : "what is in Loam now"}, and your settings. A copy of them is kept first.
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => void confirm(restore)}
                        disabled={restore.step === "restoring"}
                        className="rounded-lg bg-danger px-3 py-1.5 font-medium text-black hover:opacity-90 disabled:opacity-40"
                      >
                        {restore.step === "restoring" ? "Restoring…" : "Replace and restore"}
                      </button>
                      <button
                        autoFocus
                        onClick={() => {
                          drop();
                          setRestore({ step: "idle" });
                        }}
                        disabled={restore.step === "restoring"}
                        className="rounded-lg px-3 py-1.5 text-muted hover:text-fg disabled:opacity-40"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-muted">Puts a backup in place of what is in Loam now. You see what it holds before anything changes.</p>
                    <button onClick={() => inputRef.current?.click()} disabled={saving || restore.step !== "idle"} className={buttonClass}>
                      {restore.step === "reading" ? `Reading… ${Math.round(restore.progress * 100)}%` : "Choose a backup…"}
                    </button>
                    <input
                      ref={inputRef}
                      type="file"
                      hidden
                      aria-label="Backup file"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = ""; // so the same file can be chosen again
                        if (file) void read(file);
                      }}
                    />
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
