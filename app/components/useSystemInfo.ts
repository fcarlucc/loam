"use client";

import { useEffect, useState } from "react";
import type { ModelMemory } from "@/lib/catalog";
import type { SystemInfo } from "@/lib/types";

// The computer's chip and memory never change while the app runs: fetched once and shared.
let cached: Promise<SystemInfo | null> | null = null;

export function useSystemInfo() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  useEffect(() => {
    cached ??= fetch("/api/system")
      .then((r) => (r.ok ? (r.json() as Promise<SystemInfo>) : null))
      .catch(() => null);
    let alive = true;
    void cached.then((value) => {
      if (alive) setInfo(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

export const memoryGb = (info: SystemInfo) => Math.round(info.memoryBytes / 1024 ** 3);

// What to call the computer the app runs on: "Mac" on macOS, "computer" anywhere else and until it is known.
export const machineName = (info: SystemInfo | null) => (info?.platform === "darwin" ? "Mac" : "computer");

// The computer in a few words, as shown above the models: "Apple M2 Pro, 32 GB of memory", and the graphics
// card where there is one: "…, 32 GB of memory, GeForce RTX 4070 with 12 GB".
export function describeSystem(info: SystemInfo, memory: ModelMemory) {
  const parts = [info.chip, `${memory.ramGb} GB of memory`];
  if (memory.kind === "gpu") parts.push(`${info.gpu?.name ?? "graphics card"} with ${Math.round(memory.gpuGb)} GB`);
  if (memory.kind === "cpu") parts.push(memory.intelMac ? "no graphics acceleration on Intel Macs" : "no graphics card found");
  return parts.filter(Boolean).join(", ");
}
