"use client";

import { useCallback, useEffect, useState } from "react";
import { formatBytes } from "@/lib/format";
import type { ModelStorage } from "@/lib/types";

const buttonClass =
  "rounded-lg border border-border px-2.5 py-1 text-xs transition-colors hover:border-accent disabled:opacity-40";

// Where the built-in Ollama keeps its models: this computer unless the user chooses another folder, such as one on
// an external disk that goes from one computer to another. Nothing here copies, moves or deletes a model.
export function ModelStorageSection({ running, onChanged }: { running: boolean; onChanged: () => void }) {
  const [storage, setStorage] = useState<ModelStorage | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false); // stopped from here, to unplug the disk

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/ollama/storage", { cache: "no-store" });
      if (res.ok) setStorage(await res.json());
    } catch {}
  }, []);

  // A disk can be connected or pulled out at any moment.
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const id = setInterval(refresh, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  async function ask(key: string, url: string, method: string, body: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      return false;
    } finally {
      await refresh();
      setBusy(null);
      onChanged();
    }
  }

  async function choose(folder: string | null) {
    setStopped(false);
    if (await ask(folder ?? "own", "/api/ollama/storage", "PUT", { folder })) {
      setChoosing(false);
      setPath("");
    }
  }
  const start = async () => {
    if (await ask("start", "/api/ollama/power", "POST", { action: "start" })) setStopped(false);
  };
  const stop = async () => setStopped(await ask("stop", "/api/ollama/power", "POST", { action: "stop" }));

  if (!storage) return null;
  const { applies, folder, problem, disks } = storage;
  const custom = folder !== null || problem !== null;
  const inUse = custom && applies === "live"; // chosen, and not only for the next start
  const shown = inUse ? folder : storage.ownFolder;

  return (
    <section aria-labelledby="storage-title" className="flex flex-col gap-2">
      <h3 id="storage-title" className="flex items-baseline justify-between text-xs font-medium uppercase tracking-wide text-muted">
        Where models are kept
        {storage.freeBytes !== null && <span className="normal-case tracking-normal">{formatBytes(storage.freeBytes)} free</span>}
      </h3>
      <div className="rounded-xl border border-border px-3 py-2.5">
        <p className="text-sm">
          {inUse
            ? storage.external
              ? "On another disk"
              : "In a folder you chose"
            : applies === "no"
              ? "In Ollama's own folder"
              : storage.ownFromEnv
                ? "In the folder set with OLLAMA_MODELS"
                : "On this computer"}
        </p>
        {shown && <p className="break-all font-mono text-xs text-muted">{shown}</p>}
        {problem && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {problem}
          </p>
        )}
        {applies === "restart" &&
          (custom ? (
            <p className="mt-2 break-words text-xs">
              Quit Loam and start it again to use {folder ? <span className="break-all font-mono">{folder}</span> : "the folder you chose"}. Downloads wait until then.
            </p>
          ) : (
            <p className="mt-2 text-xs text-muted">You can choose another folder: it is used once Loam is started again.</p>
          ))}
        {applies === "no" && (
          <p className="mt-2 text-xs text-muted">
            {custom ? "The folder you chose isn't used now" : "Another folder can't be chosen now"}: Loam didn&apos;t start this Ollama. Quit Ollama and start Loam again,
            or change the folder in Ollama&apos;s own settings.
          </p>
        )}
        {stopped && !running && <p className="mt-2 text-xs">Ollama is stopped. Eject the disk from your system before you unplug it.</p>}
        <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
          {inUse && (problem || stopped) && !running && (
            <button onClick={() => void start()} disabled={busy !== null} className={buttonClass}>
              {busy === "start" ? "Starting…" : problem ? "Try again" : "Start Ollama"}
            </button>
          )}
          {inUse && storage.external && running && (
            <button onClick={() => void stop()} disabled={busy !== null} className={buttonClass}>
              {busy === "stop" ? "Stopping…" : "Stop Ollama to unplug the disk"}
            </button>
          )}
          {applies !== "no" && (
            <button onClick={() => setChoosing((c) => !c)} aria-expanded={choosing} disabled={busy !== null} className={buttonClass}>
              {choosing ? "Cancel" : "Choose another folder"}
            </button>
          )}
          {custom && (
            <button onClick={() => void choose(null)} disabled={busy !== null} className={buttonClass}>
              {busy === "own" ? "Changing…" : storage.ownFromEnv || applies === "no" ? "Forget the folder" : "Use this computer's models"}
            </button>
          )}
        </div>
      </div>

      {choosing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (path.trim()) void choose(path.trim());
          }}
          className="flex flex-col gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2.5"
        >
          <p className="text-xs text-muted">
            Models already on a disk are found, and new ones are downloaded there. The ones you have now stay where they are.
            {applies === "live" && " Ollama is started again, which ends a reply or a download under way."}
          </p>
          {disks.map((disk) => (
            <button key={disk.path} type="button" onClick={() => void choose(disk.path)} disabled={busy !== null} className={`${buttonClass} flex justify-between gap-3 py-2 text-left`}>
              <span className="truncate font-medium">{busy === disk.path ? "Changing…" : disk.name}</span>
              {disk.freeBytes !== null && <span className="shrink-0 text-muted">{formatBytes(disk.freeBytes)} free</span>}
            </button>
          ))}
          {disks.length === 0 && <p className="text-xs text-muted">No external disk is connected.</p>}
          <label htmlFor="storage-path" className="text-xs text-muted">
            Or the full path of a folder
          </label>
          <div className="flex gap-2">
            <input
              id="storage-path"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs outline-none focus:border-accent"
            />
            <button type="submit" disabled={busy !== null || !path.trim()} className={buttonClass}>
              Use folder
            </button>
          </div>
        </form>
      )}
      {error && error !== problem && (
        <p role="alert" className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
