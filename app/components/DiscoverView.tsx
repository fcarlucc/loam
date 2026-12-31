"use client";

import { useEffect, useState } from "react";
import { CATALOG, type CatalogModel, fitDetail, memoryFor, neededGb } from "@/lib/catalog";
import { discover, type Filters, measured, NO_FILTERS, SIZES } from "@/lib/discover";
import type { BenchmarkResult, EngineModels, ModelChoice } from "@/lib/types";
import { FitBadge } from "./FitBadge";
import { CheckIcon, DownloadIcon, MenuIcon, XIcon } from "./icons";
import { InstallDialog } from "./InstallDialog";
import { describeSystem, machineName, useSystemInfo } from "./useSystemInfo";

const USES = { chat: "Chat", coding: "Coding", vision: "Images", reasoning: "Reasoning" } as const;
const CAN = { vision: "Read images", tools: "Use tools", reasoning: "Reason before replying" } as const;

function Filter({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-sm text-fg outline-none focus:border-accent"
      >
        <option value="">Any</option>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

// Which model can this computer run, and which one for what: the catalog that ships with the app, judged against
// this computer. How well a model runs is an estimate and says so, until the benchmark measured it here: then its
// speed is shown, and decides whether it is slow.
export function DiscoverView({
  engines,
  onChoose,
  onInstalled,
  onClose,
  onOpenSidebar,
}: {
  engines: EngineModels[];
  onChoose: (choice: ModelChoice) => void;
  onInstalled: (engine: string, model: string) => void;
  onClose: () => void;
  onOpenSidebar: () => void;
}) {
  const system = useSystemInfo();
  const memory = system ? memoryFor(system) : null;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [installing, setInstalling] = useState<CatalogModel | null>(null);
  const [results, setResults] = useState<BenchmarkResult[]>([]);
  // The catalog's names are Ollama's: models are downloaded to it, and looked for in it.
  const engine = engines.find((e) => e.supports.pull && e.online) ?? engines.find((e) => e.supports.pull);
  const speeds = new Map(results.filter((r) => r.engine === engine?.id).map((r) => [r.model, measured(results, r.engine, r.model)!.tokensPerSecond]));
  const models = discover(CATALOG, memory, filters, speeds);
  const filtered = Object.values(filters).some(Boolean);

  useEffect(() => {
    let alive = true;
    fetch("/api/benchmark", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { results: [] }))
      .then((data: { results: BenchmarkResult[] }) => alive && setResults(data.results))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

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
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-muted">Discover models</h1>
        <button
          onClick={onClose}
          aria-label="Close discover models"
          title="Back to chat"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        >
          <XIcon width={16} height={16} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Models for this {machineName(system)}</h2>
            {system && memory && <p className="mt-1 text-sm text-muted">{describeSystem(system, memory)}</p>}
            <p className="mt-1 text-xs text-muted">
              How well a model runs is estimated from its size and this {machineName(system)}, until you measure it with the benchmark: a speed is shown only where you did. The list
              comes with Loam: nothing is fetched to show it.
            </p>
          </div>

          <div role="group" aria-label="Filters" className="flex flex-wrap items-end gap-3">
            <Filter label="Good for" value={filters.use} options={Object.entries(USES)} onChange={(use) => setFilters((f) => ({ ...f, use: use as Filters["use"] }))} />
            <Filter label="Download size" value={filters.size} options={SIZES.map((s) => [s.id, s.label])} onChange={(size) => setFilters((f) => ({ ...f, size: size as Filters["size"] }))} />
            <Filter label="Can" value={filters.can} options={Object.entries(CAN)} onChange={(can) => setFilters((f) => ({ ...f, can: can as Filters["can"] }))} />
          </div>
          <p role="status" className="-mb-2 text-xs text-muted">
            {models.length} {models.length === 1 ? "model" : "models"}
            {memory && models.length > 1 ? ", the best fit first" : ""}
          </p>

          {models.length === 0 && filtered && (
            <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border px-4 py-5">
              <p className="text-sm">No model in the list is all of that.</p>
              <button onClick={() => setFilters(NO_FILTERS)} className="rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent">
                Clear the filters
              </button>
            </div>
          )}

          <ul aria-label="Models" className="flex flex-col gap-3">
            {models.map((m) => {
              const installed = !!engine?.models.includes(m.name);
              const speed = engine && measured(results, engine.id, m.name);
              return (
                <li key={m.name} aria-label={m.label} className="flex flex-col gap-2 rounded-xl border border-border px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{m.label}</span>
                      <span className="text-sm text-muted">{m.note}</span>
                    </p>
                    {m.fit && memory && (
                      <p className="text-sm text-muted">
                        <FitBadge fit={m.fit} measured={m.judged === "measured"} /> <span className="text-xs">({m.judged === "measured" ? "measured here" : "estimate"})</span>: needs about {Math.round(neededGb(m.sizeGb))} GB of memory while
                        running{m.fit === "good" || m.judged === "measured" ? "." : `; ${fitDetail(m.fit, memory)}`}
                      </p>
                    )}
                    {speed && (
                      <p className="text-sm">
                        <span className="font-medium tabular-nums">{speed.tokensPerSecond} tok/s</span>{" "}
                        <span className="text-xs text-muted">measured here on {new Date(speed.createdAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}</span>
                      </p>
                    )}
                    <p className="text-xs text-muted">
                      {[`${m.sizeGb} GB to download`, `${m.parameters} parameters`, m.quantization, ...m.capabilities.map((c) => CAN[c].toLowerCase()), m.license].join(" · ")}
                    </p>
                  </div>
                  {installed ? (
                    <button
                      onClick={() => onChoose({ engine: engine!.id, model: m.name })}
                      aria-label={`Chat with ${m.label}`}
                      className="flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent sm:self-center"
                    >
                      <CheckIcon width={14} height={14} className="text-ok" />
                      Installed: chat
                    </button>
                  ) : (
                    <button
                      onClick={() => setInstalling(m)}
                      disabled={!engine?.online}
                      title={engine?.online ? undefined : "Start Ollama to download a model"}
                      aria-label={`Download ${m.label}`}
                      className="flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent disabled:opacity-40 sm:self-center"
                    >
                      <DownloadIcon width={14} height={14} />
                      Download
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {!engine?.online && <p className="text-sm text-muted">Start Ollama to download a model from this list.</p>}
        </div>
      </div>

      {installing && engine && (
        <InstallDialog
          engine={engine.id}
          initialName={installing.name}
          sizeGb={installing.sizeGb}
          onClose={() => setInstalling(null)}
          onInstalled={(name) => onInstalled(engine.id, name)}
        />
      )}
    </div>
  );
}
