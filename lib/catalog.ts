import catalog from "./catalog.json" with { type: "json" };
import type { SystemInfo } from "./types";

// The models offered for download: catalog.json, which ships with the app and is only ever changed by a release.
// Its fields are described in catalog.schema.json, and CONTRIBUTING.md says how to add a model.
export type Capability = "vision" | "tools" | "reasoning";
export type GoodFor = "chat" | "coding" | "reasoning" | "vision";
export type CatalogModel = {
  name: string;
  label: string;
  family: string;
  parameters: string;
  quantization: string;
  sizeGb: number; // the download
  capabilities: Capability[];
  goodFor: GoodFor[];
  note: string;
  license: string;
};
export const CATALOG = catalog.models as CatalogModel[];

// Where a model's weights can live on this computer, which decides how well it runs:
//   unified  a Mac with Apple silicon: the chip shares its memory with the GPU, and macOS lets the GPU use
//            roughly 75% of it;
//   gpu      a graphics card with memory of its own: what fits there runs well, the rest runs on the processor;
//   cpu      the model runs on the processor, from the computer's memory: no graphics card was found, or this is
//            an Intel Mac, where Ollama doesn't use the graphics card ("x86 (CPU only)" in its requirements).
export type ModelMemory =
  | { kind: "unified"; ramGb: number }
  | { kind: "gpu"; ramGb: number; gpuGb: number }
  | { kind: "cpu"; ramGb: number; intelMac?: boolean };

const toGb = (bytes: number) => bytes / 1024 ** 3;
export function memoryFor(system: SystemInfo): ModelMemory {
  const ramGb = Math.round(toGb(system.memoryBytes));
  if (system.platform === "darwin") return system.arch === "x64" ? { kind: "cpu", ramGb, intelMac: true } : { kind: "unified", ramGb };
  return system.gpu ? { kind: "gpu", ramGb, gpuGb: toGb(system.gpu.memoryBytes) } : { kind: "cpu", ramGb };
}

// While running, a model takes about its download size plus ~1.5 GB for the conversation.
export const neededGb = (sizeGb: number) => sizeGb + 1.5;
// What the processor can give a model, beside the system and the other apps.
const ramBudgetGb = (memory: ModelMemory) => memory.ramGb * 0.6;
// How much memory models can run well in.
export const modelBudgetGb = (memory: ModelMemory) =>
  memory.kind === "unified" ? memory.ramGb * 0.75 : memory.kind === "gpu" ? memory.gpuGb : ramBudgetGb(memory);
// On the processor alone, only a small model answers at a pleasant speed.
const SMALL_GB = 2.5;

// Will a model of this download size run on this computer? An estimate from sizes alone: nothing is measured,
// and the thresholds are rules of thumb. "Runs slowly" and "runs well" say what to expect, not how many tokens
// a second (the benchmark measures that).
export type Fit = "good" | "tight" | "slow" | "too-big";
export function fitFor(sizeGb: number, memory: ModelMemory): Fit {
  const need = neededGb(sizeGb);
  if (memory.kind === "unified") {
    const budget = modelBudgetGb(memory);
    return need <= budget * 0.8 ? "good" : need <= budget ? "tight" : "too-big";
  }
  if (memory.kind === "gpu") {
    if (need <= memory.gpuGb * 0.9) return "good";
    if (need <= memory.gpuGb) return "tight";
    return need <= memory.gpuGb + ramBudgetGb(memory) ? "slow" : "too-big";
  }
  if (need > ramBudgetGb(memory)) return "too-big";
  return sizeGb <= SMALL_GB ? "good" : "slow";
}
export const FIT_LABEL: Record<Fit, string> = { good: "Runs well", tight: "Tight fit", slow: "Runs slowly", "too-big": "Too big" };
export function fitDetail(fit: Fit, memory: ModelMemory): string {
  if (fit === "good") return "it should run well.";
  if (fit === "too-big") return "it probably won't fit: expect it to fail or be very slow.";
  if (fit === "tight") {
    return memory.kind === "gpu"
      ? "it should run, but it nearly fills the graphics card's memory."
      : "it should run, but slowly if other apps use a lot of memory.";
  }
  if (memory.kind === "gpu") return "it doesn't fit in the graphics card's memory, so part of it runs on the processor: expect it to be slow.";
  return memory.kind === "cpu" && memory.intelMac
    ? "on an Intel Mac it runs on the processor: expect it to be slow."
    : "without a graphics card it runs on the processor: expect it to be slow.";
}

// Same shape Ollama accepts: [registry/][namespace/]name[:tag], e.g. hf.co/user/repo:Q4_K_M
const MODEL_NAME_RE = /^[a-zA-Z0-9][\w.\-]*(\/[\w.\-]+){0,2}(:[\w.\-]+)?$/;

export function isValidModelName(name: string) {
  return name.length <= 200 && MODEL_NAME_RE.test(name);
}

// A model as any engine lists it: an Ollama name, an LM Studio id such as "org/model@q4_k_m", or the file path
// llama.cpp and MLX report. It only ever travels to the engine inside a JSON body, so any printable text is
// accepted; the engine says whether the model exists. Ollama's management routes keep the stricter check above.
export function isModelId(name: string) {
  return name.length > 0 && name.length <= 300 && name.trim() === name && !/[\u0000-\u001f\u007f]/.test(name);
}

// Ollama lists untagged models as "name:latest"; use that form so names compare equal.
export function normalizeModelName(name: string) {
  const trimmed = name.trim();
  const last = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  return last.includes(":") ? trimmed : `${trimmed}:latest`;
}
