"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type BenchmarkEvent, isUnsteady, MODES } from "@/lib/benchmark";
import type { BenchmarkMode, Spread } from "@/lib/benchmark-types";
import { type CatalogModel, memoryFor, SLOW_TOKENS_PER_SECOND } from "@/lib/catalog";
import { isSlow, quickerModel } from "@/lib/discover";
import { formatTokens } from "@/lib/format";
import { readNdjson } from "@/lib/ndjson";
import type { BenchmarkResult, EngineModels, ModelChoice, Usage } from "@/lib/types";
import { type Bar, BarChart } from "./BarChart";
import { MenuIcon, XIcon } from "./icons";
import { ShareDialog } from "./ShareDialog";
import { machineName, useSystemInfo } from "./useSystemInfo";

const DAY = 24 * 3600 * 1000;
const localDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shortDate = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" });
const seconds = (ms: number) => (ms >= 60000 ? `${(ms / 60000).toFixed(1)} min` : `${(ms / 1000).toFixed(1)} s`);
// The wait for the first text can be a few hundredths of a second.
const wait = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : seconds(ms));
const speed = (n: number) => `${n} tok/s`;
const thClass = "px-3 py-2 text-left text-xs font-medium text-muted";
const tdClass = "px-3 py-2 tabular-nums";

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border px-4 py-3">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
    </div>
  );
}

const keyOf = (c: ModelChoice) => `${c.engine}\n${c.model}`;

// The page's three tabs. The benchmark has its own, so that it is the first thing on screen for someone who
// came to measure a model, and not under a page of usage numbers.
export const DASHBOARD_TABS = [
  { id: "overview", label: "Overview" },
  { id: "benchmark", label: "Benchmark" },
  { id: "history", label: "History" },
] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number]["id"];

// What there is to say when a tab has nothing to show yet, with the one thing to do about it.
function Empty({ title, children, action }: { title: string; children: React.ReactNode; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border px-4 py-5">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-sm text-muted">{children}</p>
      {action && (
        <button onClick={action.onClick} className="mt-1 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent">
          {action.label}
        </button>
      )}
    </div>
  );
}

// "Standard", or "Standard, 4 of 5 runs" when some failed. Results saved before there were modes were one run.
function modeOf({ details }: BenchmarkResult) {
  if (!details) return MODES.quick.label;
  const planned = details.planned.short + details.planned.long;
  const label = MODES[details.mode]?.label ?? details.mode;
  return details.runs.length < planned ? `${label}, ${details.runs.length} of ${planned} runs` : label;
}

// A median with its range under it, or a dash for what the engine doesn't say.
function Figure({ spread, format }: { spread: Spread | null | undefined; format: (n: number) => string }) {
  if (!spread) return <>—</>;
  return (
    <>
      <span className="whitespace-nowrap">{format(spread.median)}</span>
      {spread.count > 1 && (
        <span className="block whitespace-nowrap text-xs text-muted">
          {format(spread.min).replace(" tok/s", "")} to {format(spread.max).replace(" tok/s", "")}
        </span>
      )}
    </>
  );
}

// One run, as a spread: how the results without details are shown. An engine that didn't say had a zero saved.
const single = (n: number): Spread | null => (n > 0 ? { median: n, min: n, max: n, count: 1 } : null);

// Benchmark runs as a table: the latest of each model on the Benchmark tab, every run on History.
function ResultsTable({ caption, rows, label }: { caption: string; rows: BenchmarkResult[]; label: (r: BenchmarkResult) => string }) {
  const long = rows.some((r) => r.details?.longReading);
  return (
    <div tabIndex={0} role="region" aria-label={`${caption}, table`} className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-border">
          <tr>
            <th className={thClass}>When</th>
            <th className={thClass}>Model</th>
            <th className={thClass}>Mode</th>
            <th className={thClass}>Generation</th>
            <th className={thClass}>Reading</th>
            {long && <th className={thClass}>Long reading</th>}
            <th className={thClass}>First token</th>
            <th className={thClass}>Load</th>
            <th className={thClass}>Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border last:border-0">
              <td className={`${tdClass} text-muted`}>{new Date(r.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</td>
              <td className="px-3 py-2 font-mono text-[13px]">{label(r)}</td>
              <td className={tdClass}>{modeOf(r)}</td>
              <td className={tdClass}>
                <Figure spread={r.details ? r.details.generation : single(r.tokensPerSecond)} format={speed} />
              </td>
              <td className={`${tdClass} ${r.protocol < 2 ? "text-muted" : ""}`}>
                <Figure spread={r.details ? r.details.reading : single(r.promptPerSecond)} format={speed} />
                {r.protocol < 2 && r.promptPerSecond > 0 && <span title="Measured by an earlier version of Loam: it may be too high"> *</span>}
              </td>
              {long && (
                <td className={tdClass}>
                  <Figure spread={r.details?.longReading} format={speed} />
                </td>
              )}
              <td className={tdClass}>
                <Figure spread={r.details?.firstToken} format={wait} />
              </td>
              <td className={`${tdClass} whitespace-nowrap`}>
                {r.loadMs > 0 ? seconds(r.loadMs) : "—"}
                {r.loadMs > 1000 && <span className="text-muted"> · cold</span>}
              </td>
              <td className={`${tdClass} whitespace-nowrap`}>{seconds(r.totalMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((r) => r.protocol < 2) && (
        <p className="border-t border-border px-3 py-2 text-xs text-muted">
          * Measured by an earlier version of Loam: a reading speed taken right after another run of the same model came out too high. The other
          figures are right.
        </p>
      )}
    </div>
  );
}

// Usage of the app (from the saved chats) and a repeatable speed benchmark of the available models.
export function DashboardView({
  engines,
  tab,
  onTab,
  onDiscover,
  onClose,
  onOpenSidebar,
}: {
  engines: EngineModels[];
  tab: DashboardTab;
  onTab: (tab: DashboardTab) => void;
  onDiscover: () => void;
  onClose: () => void;
  onOpenSidebar: () => void;
}) {
  // Every model of every engine that answers.
  const options = engines.flatMap((e) => e.models.map((model) => ({ key: keyOf({ engine: e.id, model }), choice: { engine: e.id, model }, engineName: e.name })));
  const anyOnline = engines.some((e) => e.online);
  // A model's name with its engine, once replies or results come from more than one engine.
  const engineName = (id: string) => engines.find((e) => e.id === id)?.name ?? id;
  const labelOf = (engine: string, model: string, all: { engine: string }[]) =>
    new Set(all.map((x) => x.engine)).size > 1 ? `${model} · ${engineName(engine)}` : model;
  const system = useSystemInfo();
  const memory = system ? memoryFor(system) : null;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loadedAt, setLoadedAt] = useState(0); // "today" for the chart: when the data was loaded
  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [prompt, setPrompt] = useState("");
  const [selected, setSelected] = useState<string[]>(() => options.slice(0, 1).map((o) => o.key));
  const [cold, setCold] = useState(false);
  const [mode, setMode] = useState<BenchmarkMode>("quick");
  // What is running, in words, and how much of the whole is done, 0 to 1.
  const [progress, setProgress] = useState<{ text: string; done: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [sharing, setSharing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // The arrows move between the tabs, Home and End go to the first and the last, as in any tab list.
  function onTabKey(e: React.KeyboardEvent) {
    const i = DASHBOARD_TABS.findIndex((t) => t.id === tab);
    const n = DASHBOARD_TABS.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onTab(DASHBOARD_TABS[to].id);
    tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to]?.focus();
  }

  const load = useCallback(async () => {
    try {
      const [u, b] = await Promise.all([fetch("/api/usage").then((r) => r.json()), fetch("/api/benchmark").then((r) => r.json())]);
      setUsage(u);
      setLoadedAt(Date.now());
      setResults(b.results);
      setPrompt(b.prompt);
    } catch {}
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    return () => {
      clearTimeout(first);
      abortRef.current?.abort();
    };
  }, [load]);

  async function runBenchmark() {
    const controller = new AbortController();
    abortRef.current = controller;
    setProblems([]);
    const chosen = selected.map((key) => options.find((o) => o.key === key)).filter((o) => o !== undefined);
    for (const [i, o] of chosen.entries()) {
      const { engine, model } = o.choice;
      const which = chosen.length > 1 ? ` (model ${i + 1} of ${chosen.length})` : "";
      setProgress({ text: `${model}: starting${which}`, done: i / chosen.length });
      // A model that can't be measured doesn't stop the next ones.
      try {
        const res = await fetch("/api/benchmark", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ engine, model, cold, mode }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? "Benchmark failed");
        let finished = false;
        for await (const event of readNdjson<BenchmarkEvent>(res.body)) {
          if (event.type === "progress") {
            const what = event.phase === "unloading" ? "unloading it first" : `run ${event.done + 1} of ${event.total}, ${event.kind} prompt`;
            setProgress({ text: `${model}: ${what}${which}`, done: (i + event.done / event.total) / chosen.length });
          }
          if (event.type === "error") throw new Error(event.message);
          if (event.type === "done") {
            finished = true;
            if (event.warning) setProblems((p) => [...p, `${model}: ${event.warning}`]);
          }
        }
        if (!finished) throw new Error("The benchmark was interrupted.");
        await load();
      } catch (e) {
        if (controller.signal.aborted) break;
        setProblems((p) => [...p, `${model}: ${e instanceof Error ? e.message : "Benchmark failed"}`]);
      }
    }
    setProgress(null);
    abortRef.current = null;
    await load();
  }

  async function clearResults() {
    await fetch("/api/benchmark", { method: "DELETE" }).catch(() => {});
    await load();
  }

  // Last 30 days, including days without replies.
  const perDay = new Map(usage?.daily.map((d) => [d.day, d]) ?? []);
  const days: Bar[] = Array.from({ length: 30 }, (_, i) => {
    const day = localDay(loadedAt - (29 - i) * DAY);
    const d = perDay.get(day);
    const replies = d?.replies ?? 0;
    return {
      key: day,
      label: shortDate(day),
      value: replies,
      detail: `${replies} ${replies === 1 ? "reply" : "replies"}${d?.tokens ? `, ${formatTokens(d.tokens)} tokens` : ""}`,
    };
  });

  // Latest run of each model.
  const latest = [...new Map([...results].reverse().map((r) => [keyOf(r), r])).values()];
  const fastest = Math.max(...latest.map((r) => r.details?.generation?.max ?? r.tokensPerSecond), 0);
  const share = (n: number) => `${fastest > 0 ? (n / fastest) * 100 : 0}%`;
  const ranged = latest.some((r) => (r.details?.generation?.count ?? 0) > 1);
  // What to try instead of the models that measured slow, for the engine the catalog's models are downloaded to.
  const target = engines.find((e) => e.supports.pull && e.online) ?? engines.find((e) => e.supports.pull);
  const onTarget = latest.filter((r) => r.engine === target?.id);
  const speeds = new Map(onTarget.map((r) => [r.model, r.tokensPerSecond]));
  const advice = new Map<string, { quicker: CatalogModel; slow: string[] }>(); // by the model suggested
  for (const r of memory && target ? onTarget.filter((r) => isSlow(r.tokensPerSecond)) : []) {
    const quicker = quickerModel(r.model, { memory: memory!, installed: target!.models, speeds });
    if (quicker) advice.set(quicker.name, { quicker, slow: [...(advice.get(quicker.name)?.slow ?? []), r.model] });
  }
  const unsteady = latest.filter((r) => isUnsteady(r.details?.generation ?? null));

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
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-muted">Usage & benchmark</h1>
        <button
          onClick={onClose}
          aria-label="Close usage and benchmark"
          title="Back to chat"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        >
          <XIcon width={16} height={16} />
        </button>
      </header>

      <div ref={tabsRef} role="tablist" aria-label="Usage and benchmark" onKeyDown={onTabKey} className="flex shrink-0 gap-1 border-b border-border px-3 md:px-5">
        {DASHBOARD_TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`dash-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`dash-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => onTab(t.id)}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm transition-colors ${
              tab === t.id ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"
            }`}
          >
            {t.label}
            {t.id === "benchmark" && progress !== null && <span aria-label="running" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
            {t.id === "history" && results.length > 0 && <span className="text-xs text-muted tabular-nums">{results.length}</span>}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-10 px-4 py-6">
          {tab === "overview" && (
            <section id="dash-panel-overview" role="tabpanel" aria-labelledby="dash-tab-overview" tabIndex={0} className="flex flex-col gap-5 outline-none">
              <h2 className="text-lg font-semibold tracking-tight">Usage</h2>
              {usage && usage.totals.chats === 0 && (
                <Empty title="No chats yet" action={{ label: "Run a benchmark", onClick: () => onTab("benchmark") }}>
                  Your replies, tokens and speeds are counted here from the chats you save. To see how fast a model is on this computer
                  right now, run a benchmark.
                </Empty>
              )}
              {usage && usage.totals.chats > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Tile label="Chats" value={String(usage.totals.chats)} />
                    <Tile label="Messages sent" value={String(usage.totals.sent)} />
                    <Tile label="Tokens generated" value={formatTokens(usage.totals.tokens)} />
                    <Tile label="Time generating" value={seconds(usage.totals.generatingMs)} />
                  </div>
                  <p className="-mt-2 text-xs text-muted">
                    Tokens and time come from reply statistics, which replies saved before they were added don&apos;t have.
                  </p>
                  <BarChart title="Replies per day, last 30 days" bars={days} format={(n) => String(n)} axisLabels={[days[0].label, "Today"]} />
                  {usage.models.length > 0 && (
                    <div tabIndex={0} role="region" aria-label="Usage by model, table" className="overflow-x-auto rounded-xl border border-border">
                      <table className="w-full text-sm">
                        <caption className="sr-only">Usage by model</caption>
                        <thead className="border-b border-border">
                          <tr>
                            <th className={thClass}>Model</th>
                            <th className={thClass}>Replies</th>
                            <th className={thClass}>Tokens</th>
                            <th className={thClass}>Avg speed</th>
                            <th className={thClass}>Cold starts</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usage.models.map((m) => (
                            <tr key={keyOf(m)} className="border-b border-border last:border-0">
                              <td className="px-3 py-2 font-mono text-[13px]">{labelOf(m.engine, m.model, usage.models)}</td>
                              <td className={tdClass}>{m.replies}</td>
                              <td className={tdClass}>{formatTokens(m.tokens)}</td>
                              <td className={tdClass}>{m.avgTokensPerSecond ? `${m.avgTokensPerSecond.toFixed(1)} tok/s` : "—"}</td>
                              <td className={tdClass}>{m.coldStarts ? `${m.coldStarts} (avg ${seconds(m.avgColdLoadMs ?? 0)})` : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {tab === "benchmark" && (
            <section id="dash-panel-benchmark" role="tabpanel" aria-labelledby="dash-tab-benchmark" tabIndex={0} className="flex flex-col gap-4 outline-none">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">Benchmark</h2>
                <p className="mt-1 text-sm text-muted">
                  Every run uses the same prompt with fixed settings (temperature 0, at most 300 tokens), so results compare across
                  models and over time. Prompt: <span className="italic">“{prompt}”</span>, after a first line with a number that changes at
                  every run (“Run 417.”), so that the engine reads all of it each time instead of remembering it. The extended mode adds a text of about 1,300 tokens.
                </p>
              </div>

              <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2" disabled={progress !== null}>
                <legend className="sr-only">Models to benchmark</legend>
                {options.map((o) => (
                  <label key={o.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.includes(o.key)}
                      onChange={(e) => setSelected((s) => (e.target.checked ? [...s, o.key] : s.filter((x) => x !== o.key)))}
                      className="accent-accent"
                    />
                    <span className="font-mono text-[13px]">{labelOf(o.choice.engine, o.choice.model, options.map((x) => x.choice))}</span>
                  </label>
                ))}
                <label className="flex items-center gap-2 text-sm text-muted">
                  <input type="checkbox" checked={cold} onChange={(e) => setCold(e.target.checked)} className="accent-accent" />
                  Measure a cold start (unload the model first)
                </label>
              </fieldset>

              <fieldset className="flex flex-col gap-1.5" disabled={progress !== null}>
                <legend className="mb-1.5 text-sm font-medium">How many runs</legend>
                {(Object.keys(MODES) as BenchmarkMode[]).map((m) => (
                  <label key={m} className="flex items-baseline gap-2 text-sm">
                    <input type="radio" name="benchmark-mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="translate-y-0.5 accent-accent" />
                    <span>
                      {MODES[m].label} <span className="text-muted">· {MODES[m].hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              <div className="flex items-center gap-3">
                {progress ? (
                  <button onClick={() => abortRef.current?.abort()} className="rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent">
                    Stop
                  </button>
                ) : (
                  <button
                    onClick={() => void runBenchmark()}
                    disabled={!anyOnline || selected.length === 0}
                    className="rounded-lg bg-accent-grad px-3 py-1.5 text-sm font-medium text-accent-fg disabled:opacity-40"
                  >
                    Run benchmark
                  </button>
                )}
                <span aria-live="polite" className="min-w-0 break-words text-sm text-muted">
                  {progress?.text ?? (!anyOnline ? "Start an engine to run a benchmark." : options.length === 0 ? "No model to measure yet: download one first." : "")}
                </span>
              </div>
              {progress && (
                <div className="flex flex-col gap-1.5">
                  <div
                    role="progressbar"
                    aria-label="Benchmark progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress.done * 100)}
                    aria-valuetext={progress.text}
                    className="h-1.5 overflow-hidden rounded-full bg-surface-2"
                  >
                    <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress.done * 100}%` }} />
                  </div>
                  <p className="text-xs text-muted">The first run of a large model takes a while: it has to be loaded.</p>
                </div>
              )}
              {problems.length > 0 && (
                <div role="alert" className="flex flex-col gap-1 text-sm break-words text-danger">
                  {problems.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              )}

              {latest.length === 0 && progress === null && (
                <Empty title="No benchmark run yet">
                  Tick the models to measure and press Run benchmark. Each one answers the same prompt, one after the other; the speed it
                  wrote at, the speed it read at, the wait for its first word and the time it took to load are kept here.
                </Empty>
              )}

              {latest.length > 0 && (
                // One labelled row per model: easy to compare, and still readable with a single model.
                <figure className="flex flex-col gap-2">
                  <figcaption className="text-sm font-medium">Generation speed, latest benchmark of each model</figcaption>
                  <ul className="flex flex-col gap-2">
                    {latest.map((r) => (
                      <li key={keyOf(r)} className="grid grid-cols-[minmax(0,10rem)_1fr_5.5rem] items-center gap-3 text-sm">
                        <span className="truncate font-mono text-[13px]">{labelOf(r.engine, r.model, latest)}</span>
                        <span className="relative h-3 rounded-r-[4px] bg-surface-2" aria-hidden>
                          <span className="block h-full rounded-r-[4px] bg-viz-1" style={{ width: share(r.tokensPerSecond) }} />
                          {r.details?.generation && r.details.generation.count > 1 && (
                            <span
                              className="absolute inset-y-0.5 flex items-center border-x border-fg"
                              style={{ left: share(r.details.generation.min), width: share(r.details.generation.max - r.details.generation.min) }}
                            >
                              <span className="h-px w-full bg-fg" />
                            </span>
                          )}
                        </span>
                        <span className="text-right tabular-nums">{r.tokensPerSecond} tok/s</span>
                      </li>
                    ))}
                  </ul>
                  {ranged && <p className="text-xs text-muted">Each bar is the middle value of the runs. The thin line goes from the slowest to the fastest.</p>}
                  {unsteady.map((r) => (
                    <p key={keyOf(r)} className="text-sm text-muted">
                      <span className="font-mono text-[13px] text-fg">{labelOf(r.engine, r.model, latest)}</span>: the speed changed a lot from run to
                      run. The computer was probably busy with something else: close what you don&apos;t need and run it again.
                    </p>
                  ))}
                </figure>
              )}

              {progress === null &&
                [...advice.values()].map(({ quicker, slow }) => (
                  <div key={quicker.name} role="note" aria-label="A quicker model" className="flex flex-col items-start gap-2 rounded-xl border border-border px-4 py-3 text-sm">
                    <p>
                      <span className="font-mono text-[13px]">{slow.join(", ")}</span> wrote fewer than {SLOW_TOKENS_PER_SECOND} tokens a second here.{" "}
                      <span className="font-medium">{quicker.label}</span> should be quicker on this {machineName(system)}
                      {speeds.has(quicker.name) ? `: you measured ${speeds.get(quicker.name)} tok/s.` : " (an estimate)."}
                      {target?.models.includes(quicker.name) && (speeds.has(quicker.name) ? " It is installed." : " It is installed: tick it above to measure it.")}
                    </p>
                    {!target?.models.includes(quicker.name) && (
                      <button onClick={onDiscover} className="rounded-lg border border-border px-3 py-1.5 hover:border-accent">
                        See it in Discover models
                      </button>
                    )}
                  </div>
                ))}

              {latest.length > 0 && (
                <button
                  onClick={() => setSharing(true)}
                  disabled={progress !== null} // the results are about to change
                  className="self-start rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent disabled:opacity-40"
                >
                  Share…
                </button>
              )}
              {sharing && <ShareDialog results={latest} engineName={engineName} onClose={() => setSharing(false)} />}

              {latest.length > 0 && (
                <>
                  <ResultsTable caption="Latest benchmark of each model" rows={latest} label={(r) => labelOf(r.engine, r.model, latest)} />
                  {results.length > latest.length && (
                    <button onClick={() => onTab("history")} className="self-start text-xs text-muted hover:text-fg">
                      All {results.length} results are in History
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {tab === "history" && (
            <section id="dash-panel-history" role="tabpanel" aria-labelledby="dash-tab-history" tabIndex={0} className="flex flex-col gap-4 outline-none">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">History</h2>
                <p className="mt-1 text-sm text-muted">Every benchmark made on this computer, the newest first.</p>
              </div>
              {results.length === 0 ? (
                <Empty title="No runs yet" action={{ label: "Go to Benchmark", onClick: () => onTab("benchmark") }}>
                  Each benchmark you run is kept here, so that a model can be compared with itself over time.
                </Empty>
              ) : (
                <>
                  <ResultsTable caption="Benchmark results" rows={results} label={(r) => labelOf(r.engine, r.model, results)} />
                  <button onClick={() => void clearResults()} disabled={progress !== null} className="self-start text-xs text-muted hover:text-fg">
                    Clear results
                  </button>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
