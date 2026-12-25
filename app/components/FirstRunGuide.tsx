"use client";

import { useState } from "react";
import { type CatalogModel, FIT_LABEL, fitFor, memoryFor } from "@/lib/catalog";
import { type FirstRun, starterModels } from "@/lib/first-run";
import { CopyButton } from "./CopyButton";
import { InstallDialog } from "./InstallDialog";
import type { useOllamaStatus } from "./OllamaStatus";
import { describeSystem, machineName, useSystemInfo } from "./useSystemInfo";

function Command({ children }: { children: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 px-3 py-2">
      <code className="overflow-x-auto whitespace-nowrap font-mono text-[13px]">{children}</code>
      <CopyButton text={children} label="Copy" />
    </div>
  );
}

const primary = "rounded-xl bg-accent-grad px-4 py-2.5 text-sm font-medium text-accent-fg disabled:opacity-40";

// What the empty chat shows to someone who can't chat yet: where they stand, and the one next step. It isn't a
// wizard: it follows what the engines report, moves on by itself, and is gone once there is a model.
export function FirstRunGuide({
  step,
  power,
  onInstalled,
  onOpenEngines,
}: {
  step: FirstRun;
  power: ReturnType<typeof useOllamaStatus>;
  onInstalled: (engine: string, model: string) => void;
  onOpenEngines: () => void;
}) {
  const system = useSystemInfo();
  const memory = system ? memoryFor(system) : null;
  const [downloading, setDownloading] = useState<CatalogModel | null>(null);
  const mac = system?.platform === "darwin";

  const otherEngine = (
    <button onClick={onOpenEngines} className="self-center text-sm text-muted underline-offset-4 hover:text-fg hover:underline">
      I use LM Studio, llama.cpp or another engine
    </button>
  );

  let title: string;
  let body: React.ReactNode;

  if (step.state === "no-engine") {
    title = "First, an engine to run the models";
    body = (
      <>
        <p className="text-muted">
          Loam is where you chat; a separate program, the engine, runs the models on this {machineName(system)}. Ollama is the easiest to
          start with, and it is free.
        </p>
        {mac && <Command>brew install ollama</Command>}
        <a
          href="https://ollama.com/download"
          target="_blank"
          rel="noreferrer"
          className={`${mac ? "rounded-xl border border-border px-4 py-2.5 text-sm hover:border-accent" : primary} self-center`}
        >
          {mac ? "Or download it from ollama.com" : "Get Ollama from ollama.com"}
        </a>
        <p className="text-sm text-muted">Then quit Loam and start it again: it starts Ollama for you. If Ollama is already running, this page goes on by itself.</p>
        {otherEngine}
      </>
    );
  } else if (step.state === "stopped") {
    const name = step.engine?.name ?? "The engine";
    title = `${name} isn’t running`;
    body = (
      <>
        <p className="text-muted">It is the program that runs the models. Start it, and this page goes on by itself.</p>
        {step.canStart ? (
          <button onClick={() => void power.power("start")} disabled={power.busy !== null} className={`${primary} self-center`}>
            {power.busy === "start" ? "Starting Ollama…" : "Start it now"}
          </button>
        ) : step.engine?.builtin ? (
          <>
            <Command>ollama serve</Command>
            <p className="text-sm text-muted">
              Run it in a terminal{mac ? ", or open the Ollama app" : ""}. Not installed yet?{" "}
              <a href="https://ollama.com/download" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
                Get it from ollama.com
              </a>
              .
            </p>
          </>
        ) : (
          <p className="text-sm text-muted">Open {name} and start its local server. Loam looks for it at {step.engine?.baseUrl}.</p>
        )}
        {power.error && (
          <p role="alert" className="text-sm text-danger">
            {power.error}
          </p>
        )}
        {otherEngine}
      </>
    );
  } else if (step.canDownload) {
    const starters = memory && starterModels(memory);
    title = "Choose your first model";
    body = (
      <>
        <p className="text-muted">
          {step.engine.name} is running and has no model yet. {system && memory && `For this ${machineName(system)}: ${describeSystem(system, memory)}.`}
        </p>
        {starters && memory && (
          <div className={`grid gap-3 ${starters.best ? "sm:grid-cols-2" : ""}`}>
            {(
              [
                { model: starters.quick, heading: "Quick start" },
                ...(starters.best ? [{ model: starters.best, heading: "Best for this computer" }] : []),
              ] as const
            ).map(({ model, heading }) => (
              <button
                key={model.name}
                onClick={() => setDownloading(model)}
                className="flex flex-col gap-1 rounded-xl border border-border surface-glossy px-4 py-3 text-left transition-colors hover:border-accent"
              >
                <span className="text-xs text-muted">{heading}</span>
                <span className="font-medium">{model.label}</span>
                <span className="text-sm text-muted">
                  {model.note}. {model.sizeGb} GB to download. {FIT_LABEL[fitFor(model.sizeGb, memory)]} here (an estimate).
                </span>
              </button>
            ))}
          </div>
        )}
        <p className="text-sm text-muted">More models are in the picker under the message box.</p>
      </>
    );
  } else {
    title = `${step.engine.name} has no model yet`;
    body = (
      <>
        <p className="text-muted">It is running, but it doesn’t offer any model. Download or load one there, and this page goes on by itself.</p>
        {otherEngine}
      </>
    );
  }

  return (
    <section aria-label="Getting started" className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-4 px-4 py-8 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {body}
      {downloading && step.state === "no-models" && (
        <InstallDialog
          engine={step.engine.id}
          initialName={downloading.name}
          sizeGb={downloading.sizeGb}
          onClose={() => setDownloading(null)}
          onInstalled={(name) => onInstalled(step.engine.id, name)}
        />
      )}
    </section>
  );
}
