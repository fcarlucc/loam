import { useCallback, useEffect, useRef, useState } from "react";
import { readNdjson } from "@/lib/ndjson";
import type { ChatEvent, ModelChoice, ReplyStats } from "@/lib/types";

export type Answer = {
  choice: ModelChoice;
  model: string; // as shown: the model, and its engine when there are several
  text: string;
  thinking: string; // what a reasoning model thought before answering, when the engine sends it
  stats?: ReplyStats;
  status: "waiting" | "streaming" | "done" | "stopped" | "error";
  error?: string;
  askedAt?: number; // when the question went to this model
  thinkingAt?: number; // when its reasoning began
  writingAt?: number; // when the first words of the answer came
};
export type Contender = { choice: ModelChoice; label: string };

// What a model is doing, as far as the app can tell: an answer that streams has first nothing to show (the
// engine loads the model and reads the prompt), then perhaps reasoning, then the answer itself.
export type Phase = "waiting" | "starting" | "thinking" | "writing" | "done" | "stopped" | "error";
export function phaseOf(a: Pick<Answer, "status" | "text" | "thinking">): Phase {
  if (a.status !== "streaming") return a.status;
  return a.text ? "writing" : a.thinking ? "thinking" : "starting";
}

// One question to two models, one after the other, so that only one has to be in memory at a time. Nothing is
// saved. `order` says who goes first; leaving the page stops the engines.
export function useComparison() {
  const [asked, setAsked] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const running = answers?.some((a) => a.status === "waiting" || a.status === "streaming") ?? false;

  const run = useCallback(async (pair: Contender[], content: string, order: number[] = [0, 1]): Promise<"done" | "failed" | "stopped"> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    abortRef.current = controller;
    // A round that was replaced must not write into the one that replaced it.
    const update = (i: number, change: (a: Answer) => Answer) =>
      setAnswers((list) => (abortRef.current === controller && list ? list.map((a, j) => (j === i ? change(a) : a)) : list));

    // The answers that are whole. One stays whole if its connection breaks, or is stopped, in the moment between
    // its last event and the end of the stream.
    const whole = new Set<number>();

    async function ask(i: number) {
      const { engine, model } = pair[i].choice;
      update(i, (a) => ({ ...a, status: "streaming", askedAt: Date.now() }));
      const res = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine, model, content }),
        signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
      for await (const event of readNdjson<ChatEvent>(res.body)) {
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "thinking") update(i, (a) => ({ ...a, thinking: a.thinking + event.text, thinkingAt: a.thinkingAt ?? Date.now() }));
        if (event.type === "delta") update(i, (a) => ({ ...a, text: a.text + event.text, writingAt: a.writingAt ?? Date.now() }));
        if (event.type === "done") {
          whole.add(i);
          update(i, (a) => ({ ...a, stats: event.stats, status: "done" }));
        }
      }
      if (!whole.has(i)) throw new Error("The answer was cut short.");
    }

    setAsked(content);
    setAnswers(pair.map((p) => ({ choice: p.choice, model: p.label, text: "", thinking: "", status: "waiting" })));
    let failed = false;
    for (const i of order) {
      try {
        if (signal.aborted) throw new Error();
        await ask(i);
      } catch (e) {
        if (whole.has(i)) continue;
        failed = true;
        update(i, (a) => (signal.aborted ? { ...a, status: "stopped" } : { ...a, status: "error", error: (e instanceof Error && e.message) || "Something went wrong" }));
      }
    }
    return signal.aborted ? "stopped" : failed ? "failed" : "done";
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);
  return { asked, answers, running, run, stop };
}
