"use client";

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/format";
import { readNdjson } from "@/lib/ndjson";
import { notify, snippet, userIsAway } from "@/lib/notify";
import type { ChatEvent, EngineModels, ModelChoice, ReplyStats } from "@/lib/types";
import { TypingDots } from "./Chat";
import { MenuIcon, SendIcon, StopIcon, XIcon } from "./icons";
import { Markdown } from "./Markdown";
import { Reasoning } from "./Reasoning";
import { StatsLine } from "./StatsLine";

type Answer = {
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

// What a model is doing, as far as the app can tell: an answer that streams has first nothing to show (the
// engine loads the model and reads the prompt), then perhaps reasoning, then the answer itself.
export type Phase = "waiting" | "starting" | "thinking" | "writing" | "done" | "stopped" | "error";
export function phaseOf(a: Pick<Answer, "status" | "text" | "thinking">): Phase {
  if (a.status !== "streaming") return a.status;
  return a.text ? "writing" : a.thinking ? "thinking" : "starting";
}

const PHASE_LABEL: Record<Phase, string> = {
  waiting: "Waiting for the other model…",
  starting: "Starting…",
  thinking: "Thinking…",
  writing: "Writing…",
  done: "",
  stopped: "Stopped",
  error: "Failed",
};

// The time since a moment, moving: it is seen to pass, so a long wait doesn't look like a stopped app. It keeps
// its own clock (the answers aren't drawn again at every tick), and is hidden from screen readers, which would
// otherwise read out every change.
function Elapsed({ from }: { from: number }) {
  const [now, setNow] = useState(from);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);
  return (
    <span aria-hidden data-testid="elapsed">
      {" "}
      {formatDuration(Math.max(0, now - from))}
    </span>
  );
}

const PHASE_HINT: Partial<Record<Phase, string>> = {
  starting: "The engine is loading the model or reading the question",
  thinking: "The model is reasoning before it answers",
};

const selectClass =
  "min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs outline-none focus:border-accent disabled:opacity-50";

// A model of an engine as a <select> value (a model name can hold anything but a line break).
const keyOf = (c: ModelChoice) => `${c.engine}\n${c.model}`;

// Same prompt to two models, answers side by side. The models run one after the other so only one
// has to be loaded at a time; nothing is saved to the chat history.
export function CompareView({
  engines,
  defaultChoice,
  onClose,
  onOpenSidebar,
}: {
  engines: EngineModels[];
  defaultChoice: ModelChoice;
  onClose: () => void;
  onOpenSidebar: () => void;
}) {
  // Every model of every engine that answers, named with its engine when there are several engines.
  const options = engines.flatMap((e) =>
    e.models.map((model) => ({ key: keyOf({ engine: e.id, model }), choice: { engine: e.id, model }, label: engines.length > 1 ? `${model} · ${e.name}` : model })),
  );
  const anyOnline = engines.some((e) => e.online);
  const [modelA, setModelA] = useState(() => (options.some((o) => o.key === keyOf(defaultChoice)) ? keyOf(defaultChoice) : (options[0]?.key ?? "")));
  const [modelB, setModelB] = useState(() => options.find((o) => o.key !== keyOf(defaultChoice))?.key ?? modelA);
  const [prompt, setPrompt] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const running = answers?.some((a) => a.status === "waiting" || a.status === "streaming") ?? false;
  const ready = anyOnline && !!modelA && !!modelB && !running;

  const update = (i: number, change: (a: Answer) => Answer) =>
    setAnswers((list) => list && list.map((a, j) => (j === i ? change(a) : a)));

  async function ask(i: number, choice: ModelChoice, content: string, signal: AbortSignal) {
    update(i, (a) => ({ ...a, status: "streaming", askedAt: Date.now() }));
    const res = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: choice.engine, model: choice.model, content }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong");
    for await (const event of readNdjson<ChatEvent>(res.body)) {
      if (event.type === "error") throw new Error(event.message);
      if (event.type === "thinking") update(i, (a) => ({ ...a, thinking: a.thinking + event.text, thinkingAt: a.thinkingAt ?? Date.now() }));
      if (event.type === "delta") update(i, (a) => ({ ...a, text: a.text + event.text, writingAt: a.writingAt ?? Date.now() }));
      if (event.type === "done") update(i, (a) => ({ ...a, stats: event.stats, status: "done" }));
    }
  }

  async function run() {
    const content = prompt.trim();
    if (!ready || !content) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setAsked(content);
    setPrompt("");
    const pair = [modelA, modelB].map((key) => options.find((o) => o.key === key)).filter((o) => o !== undefined);
    if (pair.length < 2) return;
    setAnswers(pair.map((o) => ({ choice: o.choice, model: o.label, text: "", thinking: "", status: "waiting" })));
    for (const [i, o] of pair.entries()) {
      if (controller.signal.aborted) {
        update(i, (a) => ({ ...a, status: "stopped" }));
        continue;
      }
      try {
        await ask(i, o.choice, content, controller.signal);
      } catch (e) {
        update(i, (a) =>
          controller.signal.aborted
            ? { ...a, status: "stopped" }
            : { ...a, status: "error", error: e instanceof Error ? e.message : "Something went wrong" },
        );
      }
    }
    // Both answers are in while the user was in another app or tab: tell them, if they asked for it.
    if (!controller.signal.aborted && userIsAway()) {
      notify({ title: "Comparison ready", body: `${pair[0].label} vs ${pair[1].label} · ${snippet(content, 80)}` });
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 md:px-5">
        <button
          onClick={onOpenSidebar}
          aria-label="Open sidebar"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg md:hidden"
        >
          <MenuIcon />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-muted">Compare models</h1>
        <button
          onClick={onClose}
          aria-label="Close comparison"
          title="Back to chat"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        >
          <XIcon width={16} height={16} />
        </button>
      </header>

      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2.5">
        <select value={modelA} onChange={(e) => setModelA(e.target.value)} disabled={running} aria-label="Model A" className={selectClass}>
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted">vs</span>
        <select value={modelB} onChange={(e) => setModelB(e.target.value)} disabled={running} aria-label="Model B" className={selectClass}>
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!answers ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-3 px-4 text-center">
            <h2 className="text-2xl font-semibold tracking-tight">Which model answers better?</h2>
            <p className="text-sm text-muted">
              Ask both models the same question and compare the answers, their speed and the time spent loading. They run one
              after the other, with your default chat settings, and nothing is saved.
            </p>
            {options.length < 2 && (
              <p className="text-sm text-muted">Only one model is available: download another from the model picker, or start another engine, to compare.</p>
            )}
          </div>
        ) : (
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6">
            <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-grad px-4 py-2.5 text-accent-fg">
              {asked}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {answers.map((a, i) => (
                <section key={i} aria-label={`Answer from ${a.model}`} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-4">
                  <h3 className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-mono">{a.model}</span>
                    <span title={PHASE_HINT[phaseOf(a)]} className="shrink-0 text-muted tabular-nums">
                      <span role="status">{PHASE_LABEL[phaseOf(a)]}</span>
                      {phaseOf(a) === "starting" && a.askedAt && <Elapsed key="starting" from={a.askedAt} />}
                      {phaseOf(a) === "thinking" && a.thinkingAt && <Elapsed key="thinking" from={a.thinkingAt} />}
                    </span>
                  </h3>
                  {a.thinking && (
                    <Reasoning
                      text={a.thinking}
                      live={phaseOf(a) === "thinking"}
                      ms={a.stats?.thinkingMs ?? (a.thinkingAt && a.writingAt ? a.writingAt - a.thinkingAt : undefined)}
                    />
                  )}
                  {a.text ? <Markdown live={a.status === "streaming"}>{a.text}</Markdown> : phaseOf(a) === "starting" && <TypingDots silent />}
                  {a.status === "error" && (
                    <p role="alert" className="text-sm text-danger">
                      {a.error}
                    </p>
                  )}
                  {a.stats && (
                    <div className="mt-auto">
                      <StatsLine stats={a.stats} reasoned={!!a.thinking} />
                    </div>
                  )}
                </section>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="shrink-0 px-4 pb-4 pt-2">
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-border surface-glossy p-2 focus-within:border-accent">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void run();
              }
            }}
            rows={2}
            autoFocus
            disabled={!anyOnline}
            placeholder={anyOnline ? "Ask both models…" : "Start an engine to compare"}
            aria-label="Prompt for both models"
            className="max-h-[200px] flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted disabled:cursor-not-allowed"
          />
          {running ? (
            <button
              onClick={() => abortRef.current?.abort()}
              aria-label="Stop"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-2 text-fg hover:border-accent"
            >
              <StopIcon width={14} height={14} />
            </button>
          ) : (
            <button
              onClick={() => void run()}
              disabled={!ready || !prompt.trim()}
              aria-label="Ask both models"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-grad text-accent-fg transition-opacity disabled:opacity-30"
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
