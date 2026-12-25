"use client";

import { useEffect, useRef, useState } from "react";
import { canAnswer, drawOrder, drawPair, verdict, type Vote, VOTES } from "@/lib/arena";
import { QUESTION_MAX, QUESTION_TOO_LONG } from "@/lib/compare";
import { formatDuration } from "@/lib/format";
import { notify, snippet, userIsAway } from "@/lib/notify";
import type { ChatSummary } from "@/lib/types";
import { ArenaVotes, type Kept } from "./ArenaVotes";
import { CheckIcon, SendIcon, StopIcon } from "./icons";
import { Markdown } from "./Markdown";
import { Reasoning } from "./Reasoning";
import { StatsLine } from "./StatsLine";
import { type Answer, type Contender, useComparison } from "./useComparison";

const SIDES = ["A", "B"] as const;
const buttonClass = "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:border-accent disabled:opacity-40";
// A model by its engine and name: its label changes when an engine is added.
const keyOf = ({ choice }: Contender) => `${choice.engine}\n${choice.model}`;
// A key held down must not press the button that takes the place of the one it pressed.
const ignoreRepeat = (e: React.KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};
const QUIET_MS = 600;

// The blind comparison. Two models are drawn for every question, on sides drawn too; both answers appear
// together, with nothing that tells who wrote them; the vote reveals the names and the figures.
//
// What would give a model away stays out of the page until then: its name, its figures, that it reasoned, and
// which answer came first or faster. While the models work the page says how many have finished, not which.
export function ArenaView({ options, anyOnline, onContinued }: { options: Contender[]; anyOnline: boolean; onContinued: (chat: ChatSummary) => void }) {
  const able = options.filter((o) => canAnswer(o.choice.model));
  const [out, setOut] = useState<string[]>([]); // the models the user left out of the draw
  const pool = able.filter((o) => !out.includes(keyOf(o)));
  const [prompt, setPrompt] = useState("");
  const { asked, answers, running, run, stop } = useComparison();
  const [vote, setVote] = useState<Vote | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [saved, setSaved] = useState<"yes" | "failed" | null>(null); // this round's vote, once the server has answered
  const [problem, setProblem] = useState<string | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const voteRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const answersRef = useRef<HTMLDivElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  // The round on screen: what the server answers about an earlier one, or after the page was left, is ignored.
  // Its flags are read at once, unlike state, so that two clicks in a row count as one.
  const round = useRef({ voted: false, continuing: false });
  useEffect(
    () => () => {
      round.current = { voted: true, continuing: true };
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    fetch("/api/arena/votes", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Kept | null) => alive && data && setKept(data))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // There is something to judge only if both models answered. A round that failed or was stopped has no vote, so
  // its names have nothing left to hide.
  const complete = !!answers && answers.every((a) => a.status === "done");
  const voting = complete && !vote && !skipped;
  const revealed = !!answers && !running && !voting;
  const tooLong = prompt.trim().length > QUESTION_MAX; // kept in the box, to be shortened
  const ready = anyOnline && pool.length > 1 && !running && !voting;

  // `again`: the same question once more, which leaves alone whatever is being written.
  async function start(content: string, again = false) {
    const pair = drawPair(pool);
    if (!ready || !content || content.length > QUESTION_MAX || !pair) return;
    round.current = { voted: false, continuing: false };
    if (!again) setPrompt("");
    setVote(null);
    setSkipped(false);
    setSaved(null);
    setContinuing(false);
    setProblem(null);
    const outcome = await run(pair, content, drawOrder());
    if (outcome === "done" && userIsAway()) notify({ title: "Both answers are ready", body: `Which one is better? · ${snippet(content, 80)}` });
  }

  async function choose(choice: Vote) {
    const current = round.current;
    if (!answers || !voting || current.voted) return;
    current.voted = true;
    setVote(choice);
    const res = await fetch("/api/arena/votes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ a: answers[0].choice, b: answers[1].choice, vote: choice }),
    }).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as (Kept & { saved: boolean }) | null) : null;
    if (data) setKept({ keep: data.keep, votes: data.votes });
    if (round.current !== current) return;
    if (data?.saved) setSaved("yes");
    else if (!data && kept?.keep) setSaved("failed");
  }

  function skip() {
    if (round.current.voted) return;
    round.current.voted = true;
    setSkipped(true);
  }

  function changeKept(next: Kept) {
    setKept(next);
    if (next.votes.length === 0) setSaved(null); // deleted: this round's vote isn't kept any more
  }

  async function continueWith(a: Answer) {
    const current = round.current;
    if (current.continuing) return;
    current.continuing = true;
    setContinuing(true);
    setProblem(null);
    const res = await fetch("/api/arena/continue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: a.choice.engine, model: a.choice.model, prompt: asked, text: a.text, ...(a.thinking ? { thinking: a.thinking } : {}), stats: a.stats }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { chat?: ChatSummary; error?: string } | null;
    if (round.current !== current) return;
    if (res?.ok && data?.chat) return onContinued(data.chat);
    current.continuing = false;
    setContinuing(false);
    setProblem(data?.error ?? "The chat couldn't be created.");
  }

  // The keyboard follows the round: to the vote when both answers are in, then to what it revealed.
  useEffect(() => {
    if (!voting) return;
    const view = scrollRef.current;
    if (view && answersRef.current) {
      // From the question, unless it is so long that the answers would be out of sight: then from the answers.
      const top = answersRef.current.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;
      view.scrollTop = top > view.clientHeight / 2 ? top - 16 : 0;
    }
    voteRef.current?.focus({ preventScroll: true });
  }, [voting]);
  useEffect(() => {
    if (vote || skipped) resultRef.current?.focus();
  }, [vote, skipped]);
  // Stop and "Ask again" go away when pressed. Whoever pressed one is taken to the other; whoever is writing isn't moved.
  useEffect(() => {
    if (!answers || (document.activeElement && document.activeElement !== document.body)) return;
    if (running) stopRef.current?.focus();
    else if (!complete) againRef.current?.focus();
  }, [running, complete, answers]);
  // 1 to 4 vote from anywhere on the page, unless something is being typed. Not before a pause: someone writing
  // the next question when the answers come in goes on typing, and would vote with a digit meant for the text.
  const lastTyped = useRef(0);
  useEffect(() => {
    if (voting) lastTyped.current = Date.now();
  }, [voting]);
  useEffect(() => {
    if (!voting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select") || document.querySelector("dialog[open]")) return;
      const quiet = Date.now() - lastTyped.current >= QUIET_MS;
      lastTyped.current = Date.now();
      const option = VOTES.find((_, i) => e.key === String(i + 1));
      if (!option || !quiet || e.repeat) return;
      e.preventDefault();
      void choose(option.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // How a round that has no vote ended.
  const ending = answers?.some((a) => a.status === "error") ? "This round can't be judged: a model didn't answer." : "Round stopped.";
  const finished = answers?.filter((a) => a.status === "done" || a.status === "error").length ?? 0;
  const progress = finished === 0 ? "Two models are answering…" : "One model has finished, waiting for the other…";
  // Read out by screen readers. Empty when the focus moves to the vote or to the result, which are read then.
  const spoken = running ? progress : revealed && !complete ? ending : "";

  const winner = vote === "a" ? 0 : vote === "b" ? 1 : null;

  return (
    <>
      <p role="status" className="sr-only">
        {spoken}
      </p>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {!answers ? (
          <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-6 px-4 py-8">
            <div className="flex flex-col items-center gap-3 text-center">
              <div aria-hidden className="flex gap-2">
                {SIDES.map((side) => (
                  <span key={side} className="flex h-14 w-11 items-center justify-center rounded-lg border border-border surface-glossy text-lg font-semibold text-accent">
                    {side}
                  </span>
                ))}
              </div>
              <h2 className="text-2xl font-semibold tracking-tight">Judge the answer, not the name</h2>
              <p className="text-sm text-muted">
                Two of your models answer the same question. You see both answers at once, without knowing who wrote them, and say which is
                better. Then the names come out.
              </p>
            </div>
            {able.length < 2 ? (
              <p className="text-sm text-muted">Only one model is available: download another from the model picker, or start another engine, to compare.</p>
            ) : (
              <fieldset className="flex w-full flex-col gap-2 rounded-xl border border-border px-4 py-3">
                <legend className="px-1 text-xs text-muted">In the draw</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {able.map((o) => (
                    <label key={keyOf(o)} className="flex min-h-6 min-w-0 items-center gap-2 break-all font-mono text-xs">
                      <input
                        type="checkbox"
                        checked={!out.includes(keyOf(o))}
                        onChange={(e) => setOut((list) => (e.target.checked ? list.filter((k) => k !== keyOf(o)) : [...list, keyOf(o)]))}
                        className="shrink-0 accent-accent"
                      />
                      {o.label}
                    </label>
                  ))}
                </div>
                {pool.length < 2 ? (
                  <p className="text-xs text-danger">Choose at least two.</p>
                ) : (
                  pool.length === 2 && <p className="text-xs text-muted">With two models the question is only which is which: the more there are, the fairer it is.</p>
                )}
              </fieldset>
            )}
            {kept && <ArenaVotes kept={kept} options={options} onChange={changeKept} />}
          </div>
        ) : (
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6">
            <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-grad px-4 py-2.5 text-accent-fg">{asked}</div>
            {running ? (
              <Waiting finished={finished} progress={progress} />
            ) : (
              <>
                {revealed && (
                  <div ref={resultRef} tabIndex={-1} className="arena-in flex flex-col items-center gap-1 py-1 text-center outline-none">
                    <p className="max-w-full break-words text-lg font-semibold tracking-tight">
                      {complete ? verdict(vote, [answers[0].model, answers[1].model]) : ending}
                    </p>
                    {saved === "yes" && <p className="text-xs text-muted">Vote kept on this computer.</p>}
                    {saved === "failed" && (
                      <p role="alert" className="text-sm text-danger">
                        This vote couldn&apos;t be saved.
                      </p>
                    )}
                  </div>
                )}
                <div ref={answersRef} className="grid gap-4 md:grid-cols-2">
                  {answers.map((a, i) => (
                    <section
                      key={i}
                      aria-label={revealed ? `Answer ${SIDES[i]}, from ${a.model}` : `Answer ${SIDES[i]}`}
                      className={`arena-in flex min-w-0 flex-col gap-3 rounded-xl border bg-bg p-4 ${winner === i ? "border-accent" : "border-border"}`}
                    >
                      {/* Stays in sight while a long answer scrolls: on a phone one is under the other. */}
                      <h2 className="sticky top-0 z-10 -mx-4 -mt-4 flex flex-wrap items-center gap-2.5 rounded-t-xl bg-bg px-4 pb-2 pt-4 text-sm">
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm font-semibold ${winner === i ? "bg-accent-grad text-accent-fg" : "bg-surface-2"}`}>{SIDES[i]}</span>
                        {revealed && <span className="arena-in min-w-0 flex-1 basis-32 break-all font-mono text-xs">{a.model}</span>}
                        {winner === i && (
                          <span className="ml-auto flex shrink-0 items-center gap-1 text-xs font-medium">
                            <CheckIcon width={14} height={14} className="text-accent" />
                            Your choice
                          </span>
                        )}
                      </h2>
                      {revealed && a.thinking && <Reasoning text={a.thinking} live={false} ms={a.stats?.thinkingMs ?? (a.thinkingAt && a.writingAt ? a.writingAt - a.thinkingAt : undefined)} />}
                      {a.text.trim() ? <Markdown>{a.text}</Markdown> : complete && <p className="text-sm italic text-muted">(An empty answer)</p>}
                      {a.status === "error" && (
                        <p role="alert" className="text-sm text-danger">
                          {a.error}
                        </p>
                      )}
                      {a.status === "stopped" && <p className="text-sm text-muted">Stopped</p>}
                      {revealed && (a.stats || a.text) && (
                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                          {a.stats ? <StatsLine stats={a.stats} reasoned={!!a.thinking} /> : <span />}
                          {a.status === "done" && a.text.trim() && (
                            <button onClick={() => void continueWith(a)} disabled={continuing} aria-label={`Continue the chat with ${a.model}`} className={buttonClass}>
                              Continue with this one
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  ))}
                </div>
                {problem && (
                  <p role="alert" className="text-center text-sm text-danger">
                    {problem}
                  </p>
                )}
                {revealed && kept && <div className="mx-auto w-full max-w-xl pt-2"><ArenaVotes kept={kept} options={options} onChange={changeKept} /></div>}
              </>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 px-4 pb-4 pt-2">
        {voting ? (
          <div
            ref={voteRef}
            role="group"
            aria-labelledby="arena-question"
            tabIndex={-1}
            className="arena-in mx-auto flex max-w-3xl flex-col gap-2.5 rounded-2xl border border-accent surface-glossy p-3 outline-none"
          >
            <div className="flex items-baseline justify-between gap-3 px-1">
              <h2 id="arena-question" className="text-sm font-semibold">
                Which answer is better?
              </h2>
              <button onClick={skip} className="min-h-6 text-xs text-muted underline-offset-2 hover:text-fg hover:underline">
                Skip<span className="max-sm:sr-only">, and show the names</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {VOTES.map((v, i) => (
                <button
                  key={v.id}
                  onClick={() => void choose(v.id)}
                  aria-keyshortcuts={String(i + 1)}
                  className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm font-medium transition-colors hover:border-accent"
                >
                  {v.label}
                  <kbd aria-hidden className="hidden rounded border border-border px-1 text-[10px] font-normal text-muted sm:inline">
                    {i + 1}
                  </kbd>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            {revealed && asked && (
              <div className="flex justify-center">
                <button ref={againRef} onKeyDown={ignoreRepeat} onClick={() => void start(asked, true)} disabled={!ready} className={buttonClass}>
                  Ask again, with a new draw
                </button>
              </div>
            )}
            {tooLong && (
              <p role="alert" className="text-center text-sm text-danger">
                {QUESTION_TOO_LONG}
              </p>
            )}
            <div className="flex items-end gap-2 rounded-2xl border border-border surface-glossy p-2 focus-within:border-accent">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void start(prompt.trim());
                  }
                }}
                rows={2}
                autoFocus={!answers}
                disabled={!anyOnline}
                placeholder={!anyOnline ? "Start an engine to compare" : running ? "Write the next question meanwhile…" : answers ? "Another question, for a new round…" : "Ask two of your models…"}
                aria-label="Question for the blind comparison"
                className="max-h-[200px] flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted disabled:cursor-not-allowed"
              />
              {running ? (
                <button key="stop" ref={stopRef} onKeyDown={ignoreRepeat} onClick={stop} aria-label="Stop" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-2 text-fg hover:border-accent">
                  <StopIcon width={14} height={14} />
                </button>
              ) : (
                <button
                  key="start"
                  onClick={() => void start(prompt.trim())}
                  disabled={!ready || !prompt.trim() || tooLong}
                  aria-label="Start the round"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-grad text-accent-fg transition-opacity disabled:opacity-30"
                >
                  <SendIcon />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// While the models answer: two cards still face down, how many models have finished, and the time passing.
function Waiting({ finished, progress }: { finished: number; progress: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - from), 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <div className="flex flex-col items-center gap-2 py-1">
        <p aria-hidden data-testid="arena-progress" className="text-center text-lg font-semibold tracking-tight">
          {progress}
        </p>
        <div aria-hidden className="flex items-center gap-2">
          {[0, 1].map((i) => (
            <span key={i} className={`h-1.5 w-16 rounded-full ${i < finished ? "bg-accent" : i === finished ? "animate-pulse bg-accent-soft" : "bg-surface-2"}`} />
          ))}
          <span className="w-12 text-xs text-muted tabular-nums">{formatDuration(elapsed)}</span>
        </div>
        <p className="text-center text-xs text-muted">You will see them together, so that neither gives itself away by being faster.</p>
      </div>
      <div aria-hidden className="grid gap-4 md:grid-cols-2">
        {SIDES.map((side, i) => (
          <div key={side} className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-surface-2 text-sm font-semibold">{side}</span>
            {[92, 100, 84, 96, 58].map((width, line) => (
              <span key={line} className="arena-line h-3 rounded bg-surface-2" style={{ width: `${width}%`, animationDelay: `${(line + i * 2) * 120}ms` }} />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
