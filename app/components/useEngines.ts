"use client";

import { useCallback, useEffect, useState } from "react";
import type { EngineModels, ModelChoice } from "@/lib/types";

const NONE: EngineModels[] = [];

// Every engine with its models and whether it answers, kept fresh while the page is visible: the model
// picker shows offline engines, and a model becomes available as soon as its engine comes up.
export function useEngines() {
  const [{ engines, suggested }, setState] = useState<{ engines: EngineModels[] | null; suggested: ModelChoice | null }>({ engines: null, suggested: null });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/models", { cache: "no-store" });
      if (res.ok) setState((await res.json()) as { engines: EngineModels[]; suggested: ModelChoice | null });
    } catch {}
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), 5000);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return { engines: engines ?? NONE, loaded: engines !== null, suggested, refresh };
}

// How an engine that doesn't answer is described, where the page would otherwise say "Ollama is stopped".
// Without a model chosen there is no engine to speak of either, though some may be set up, or even running.
export function offlineLabel(engine: EngineModels | undefined, engines: EngineModels[]) {
  if (!engine && engines.some((e) => e.online)) return "No model yet";
  engine ??= engines.find((e) => e.builtin) ?? engines[0];
  if (!engine) return "No engine is set up";
  return engine.builtin ? "Ollama is stopped" : `${engine.name} is offline`;
}
