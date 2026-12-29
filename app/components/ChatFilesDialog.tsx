"use client";

import { useEffect, useRef, useState } from "react";
import { saveFile } from "@/lib/card-image";
import { chatFileName, chatFileParts, chatMarkdown, type FileChat, readChatFile, type ReadChats } from "@/lib/chat-file";
import type { ChatSummary, ModelChoice } from "@/lib/types";
import { XIcon } from "./icons";

const buttonClass = "self-start rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:border-accent disabled:opacity-40";
const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
const message = (e: unknown) => (e instanceof TypeError ? "The app isn't answering" : e instanceof Error ? e.message : "Something went wrong");
const PIECE = 1_000_000; // characters: well under what a request may carry, whatever they are
const MAX_FILE_BYTES = 400_000_000;

async function answer(res: Response) {
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
  return res;
}
const chatJson = async (id: number) => (await answer(await fetch(`/api/chats/${id}/export`, { cache: "no-store" }))).text();

// Saves one chat: the conversation on screen to read (Markdown), or everything in it to import again (JSON).
export async function exportOne(chat: ChatSummary, format: "md" | "json") {
  const json = await chatJson(chat.id);
  const [parts, type] = format === "md" ? [[chatMarkdown(JSON.parse(json) as FileChat)], "text/markdown"] : [chatFileParts([json]), "application/json"];
  const name = chatFileName(chat.title, format);
  saveFile(new Blob(parts, { type: `${type};charset=utf-8` }), name);
  return name;
}

type Import = { step: "idle" } | { step: "reading" } | ({ step: "confirm" | "importing" } & ReadChats) | { step: "done"; chats: number; filesLeft: number };

// Chats out to files, and in from them: Loam's own, or another app's export.
export function ChatFilesDialog({
  current,
  chats,
  choice,
  onImported,
  onClose,
}: {
  current: ChatSummary | null; // the saved chat on screen
  chats: ChatSummary[];
  choice: ModelChoice;
  onImported: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closed = useRef(false);
  const [exporting, setExporting] = useState<string | null>(null); // what the button says meanwhile
  const [saved, setSaved] = useState<string | null>(null);
  const [state, setState] = useState<Import>({ step: "idle" });
  const [error, setError] = useState<string | null>(null);
  const busy = exporting !== null || state.step === "reading" || state.step === "importing";

  useEffect(() => {
    closed.current = false;
    dialogRef.current?.showModal();
  }, []);

  function close() {
    if (state.step === "importing") return;
    closed.current = true;
    dialogRef.current?.close();
    onClose();
  }

  async function save(run: () => Promise<string | null>) {
    setSaved(null);
    setError(null);
    setExporting("Exporting…");
    try {
      setSaved(await run());
    } catch (e) {
      setError(message(e));
    }
    setExporting(null);
  }

  async function exportAll() {
    const all: string[] = [];
    for (const [i, chat] of chats.entries()) {
      if (closed.current) return null;
      setExporting(`Exporting ${i + 1} of ${chats.length}…`);
      all.push(await chatJson(chat.id));
    }
    const now = new Date();
    const name = `loam-chats-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.json`;
    saveFile(new Blob(chatFileParts(all), { type: "application/json" }), name);
    return name;
  }

  async function read(files: File[]) {
    setError(null);
    setSaved(null);
    setState({ step: "reading" });
    const all: ReadChats = { chats: [], sources: [], missing: 0, skipped: 0 };
    try {
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is too large.`);
        const found = readChatFile(await file.text());
        if ("error" in found) throw new Error(`${file.name} can't be imported: ${found.error}.`);
        for (const chat of found.chats) all.chats.push(chat);
        for (const s of found.sources) if (!all.sources.includes(s)) all.sources.push(s);
        all.missing += found.missing;
        all.skipped += found.skipped;
      }
      setState({ step: "confirm", ...all });
    } catch (e) {
      setState({ step: "idle" });
      setError(e instanceof Error ? e.message : "The file can't be read");
    }
  }

  async function confirm(found: Extract<Import, { step: "confirm" | "importing" }>) {
    setError(null);
    setState({ ...found, step: "importing" });
    try {
      const text = JSON.stringify(found.chats);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
      for (let piece = 0; ; piece++) {
        const last = (piece + 1) * PIECE >= text.length;
        const res = await fetch("/api/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, piece, last, text: text.slice(piece * PIECE, (piece + 1) * PIECE), ...(last ? choice : {}) }),
        });
        const data = await (await answer(res)).json();
        if (!last) continue;
        setState({ step: "done", chats: data.chats, filesLeft: data.filesLeft + found.missing });
        onImported();
        return;
      }
    } catch (e) {
      setState({ ...found, step: "confirm" });
      setError(message(e));
    }
  }

  const found = state.step === "confirm" || state.step === "importing" ? state : null;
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
      aria-labelledby="chat-files-title"
      className="m-auto max-h-[85vh] w-[min(94vw,32rem)] rounded-2xl border border-border surface-glossy p-0 text-fg backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-5 pr-2">
          <h2 id="chat-files-title" className="text-sm font-semibold">
            Import and export chats
          </h2>
          <button onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            <XIcon width={16} height={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-5 text-sm">
          {error && (
            <p role="alert" className="break-words rounded-lg bg-surface-2 px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">Import</h3>
            {found ? (
              <div role="group" aria-label="Import these chats?" className="flex flex-col gap-3 rounded-xl border border-border p-3">
                <p>
                  {plural(found.chats.length, "chat")} from {found.sources.join(" and ")}, with{" "}
                  {plural(
                    found.chats.reduce((n, c) => n + (Array.isArray(c?.messages) ? c.messages.length : 0), 0),
                    "message",
                  )}
                  .
                </p>
                <p className="text-muted">
                  They are added to the chats you have. Importing the same file twice adds them twice.
                  {found.missing > 0 && ` ${plural(found.missing, "attached file")} can't come along: the export doesn't contain them.`}
                  {found.skipped > 0 && ` ${plural(found.skipped, "entry").replace("entrys", "entries")} without a conversation will be skipped.`}
                </p>
                <div className="flex gap-2">
                  <button
                    autoFocus
                    onClick={() => void confirm(found)}
                    disabled={busy}
                    className="rounded-lg bg-accent-grad px-3 py-1.5 font-medium text-accent-fg disabled:opacity-40"
                  >
                    {state.step === "importing" ? "Importing…" : "Import"}
                  </button>
                  <button onClick={() => setState({ step: "idle" })} disabled={busy} className="rounded-lg px-3 py-1.5 text-muted hover:text-fg disabled:opacity-40">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                {state.step === "done" && (
                  <p role="status" className="text-ok">
                    {plural(state.chats, "chat")} imported.
                    {state.filesLeft > 0 && ` ${plural(state.filesLeft, "attached file")} couldn't come along.`}
                  </p>
                )}
                <p className="text-muted">
                  Chats exported from Loam, Open WebUI, ChatGPT or Claude. The last two send you a ZIP: open it, and choose the{" "}
                  <span className="font-mono text-xs">conversations.json</span> inside (all of them, if there are several). Files are read on this
                  computer, and sent nowhere.
                </p>
                <button onClick={() => inputRef.current?.click()} disabled={busy} className={buttonClass}>
                  {state.step === "reading" ? "Reading…" : "Choose files…"}
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".json,application/json"
                  multiple
                  hidden
                  aria-label="Files to import"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = ""; // so the same file can be chosen again
                    if (files.length) void read(files);
                  }}
                />
              </>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="font-medium">Export</h3>
            <p className="text-muted">
              Markdown is the conversation on screen, to read or share. JSON is everything, with the other versions and the files, to import again.
            </p>
            <div className="flex flex-wrap gap-2">
              {current && (
                <>
                  <button onClick={() => void save(() => exportOne(current, "md"))} disabled={busy} className={buttonClass}>
                    This chat, Markdown
                  </button>
                  <button onClick={() => void save(() => exportOne(current, "json"))} disabled={busy} className={buttonClass}>
                    This chat, JSON
                  </button>
                </>
              )}
              <button onClick={() => void save(exportAll)} disabled={busy || !chats.length} className={buttonClass}>
                {exporting ?? "All chats, JSON"}
              </button>
            </div>
            {saved && (
              <p role="status" className="break-words text-ok">
                Saved as {saved}
              </p>
            )}
          </section>
        </div>
      </div>
    </dialog>
  );
}
