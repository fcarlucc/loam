import { useRef, useState } from "react";
import { type ArenaVote, verdict, voteNames } from "@/lib/arena";
import type { Contender } from "./useComparison";

export type Kept = { keep: boolean; votes: ArenaVote[] };

// Whether votes are kept, and those that are: a plain list, newest first. No ranking: a handful of votes on
// different questions doesn't make one.
export function ArenaVotes({ kept, options, onChange }: { kept: Kept; options: Contender[]; onChange: (kept: Kept) => void }) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const switchRef = useRef<HTMLInputElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  // The buttons that ask and answer replace each other: the keyboard is taken to what comes next.
  const cancel = () => {
    setAsking(false);
    requestAnimationFrame(() => deleteRef.current?.focus());
  };
  async function change(method: "PUT" | "DELETE", body?: object) {
    setFailed(false);
    setAsking(false);
    const res = await fetch("/api/arena/votes", { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
    if (res?.ok) onChange(await res.json());
    else setFailed(true);
    if (method === "DELETE") switchRef.current?.focus();
  }
  const n = kept.votes.length;
  return (
    <div className="flex w-full flex-col gap-2 text-sm">
      <label className="flex items-start gap-2">
        <input ref={switchRef} type="checkbox" checked={kept.keep} onChange={(e) => void change("PUT", { keep: e.target.checked })} className="mt-0.5 accent-accent" />
        <span>
          Keep my votes on this computer
          <span className="block text-xs text-muted">Only the two models, your choice and the date. Never the question or the answers.</span>
        </span>
      </label>
      {n > 0 && (
        <details className="rounded-xl border border-border">
          <summary className="cursor-pointer px-4 py-2.5 text-sm">
            {n === 1 ? "1 vote kept" : `${n} votes kept`}
          </summary>
          <ul aria-label="Votes kept" tabIndex={0} className="max-h-56 overflow-y-auto border-t border-border px-4 py-2">
            {kept.votes.map((v) => (
              <li key={v.id} className="flex items-baseline justify-between gap-4 py-1 text-xs">
                <span className="min-w-0 break-words">{verdict(v.vote, voteNames(v, options))}</span>
                <span className="shrink-0 text-muted">{new Date(v.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-3 border-t border-border px-4 py-2 text-xs">
            {asking ? (
              <>
                <span>Delete every vote?</span>
                <button onClick={() => void change("DELETE")} className="min-h-6 px-1 font-medium text-danger hover:underline">
                  Delete
                </button>
                <button autoFocus onClick={cancel} className="min-h-6 px-1 text-muted hover:text-fg">
                  Cancel
                </button>
              </>
            ) : (
              <button ref={deleteRef} onClick={() => setAsking(true)} className="min-h-6 text-muted hover:text-fg">
                Delete all votes…
              </button>
            )}
          </div>
        </details>
      )}
      {failed && (
        <p role="alert" className="text-xs text-danger">
          That didn&apos;t work. Try again.
        </p>
      )}
    </div>
  );
}
