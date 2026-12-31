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
  mixture?: boolean; // a mixture of experts: all of it is in memory, but each word reads only a small part of it
  appleSilicon?: boolean; // a build for Ollama's MLX engine, which only runs on a Mac with Apple silicon
};
export const CATALOG = catalog.models as CatalogModel[];
export const catalogModel = (name: string) => CATALOG.find((m) => m.name === normalizeModelName(name));
// The models that can run on this kind of computer. Until it is known, only those that run on any.
export const catalogFor = (memory: ModelMemory | null, models: CatalogModel[] = CATALOG) =>
  models.filter((m) => !m.appleSilicon || memory?.kind === "unified");

// Where a model's weights can live on this computer, which decides how well it runs:
//   unified  a Mac with Apple silicon: the chip shares its memory with the GPU, and macOS lets the GPU use
//            roughly 75% of it. `gbPerSecond` is how fast that memory is read, where the chip is known;
//   gpu      a graphics card with memory of its own: what fits there runs well, the rest runs on the processor;
//   cpu      the model runs on the processor, from the computer's memory: no graphics card was found, or this is
//            an Intel Mac, where Ollama doesn't use the graphics card ("x86 (CPU only)" in its requirements).
export type ModelMemory =
  | { kind: "unified"; ramGb: number; gbPerSecond?: number }
  | { kind: "gpu"; ramGb: number; gpuGb: number }
  | { kind: "cpu"; ramGb: number; intelMac?: boolean };

// Memory bandwidth of Apple's chips in GB/s, by generation: the plain chip, Pro, Max, Ultra. Where chips with the
// same name differ, the lower figure. From https://github.com/ggml-org/llama.cpp/discussions/4167
const BANDWIDTH: Record<string, number[]> = {
  M1: [68, 200, 400, 800],
  M2: [100, 200, 400, 800],
  M3: [100, 150, 300, 800],
  M4: [120, 273, 410],
  M5: [154, 307, 460, 1228],
};
function bandwidth(chip: string | null): number | undefined {
  const [, generation = "", tier = ""] = chip?.match(/^Apple (M\d+)(?: (Pro|Max|Ultra))?$/) ?? [];
  return BANDWIDTH[generation]?.[["", "Pro", "Max", "Ultra"].indexOf(tier)];
}

const toGb = (bytes: number) => bytes / 1024 ** 3;
export function memoryFor(system: SystemInfo): ModelMemory {
  const ramGb = Math.round(toGb(system.memoryBytes));
  if (system.platform === "darwin") {
    if (system.arch === "x64") return { kind: "cpu", ramGb, intelMac: true };
    const gbPerSecond = bandwidth(system.chip);
    return gbPerSecond ? { kind: "unified", ramGb, gbPerSecond } : { kind: "unified", ramGb };
  }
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
// Below this many tokens a second a reply is slow to wait for, above all when the model reasons first.
export const SLOW_TOKENS_PER_SECOND = 10;
// To write one token, a model reads all of its weights. 70% of the memory's bandwidth is a cautious
// middle value: in the discussion above most chips reach more with a large file, but not every model does as well.
const quickGb = (gbPerSecond: number) => (gbPerSecond * 0.7) / SLOW_TOKENS_PER_SECOND;

// Will this model run on this computer? An estimate from its download size, and on a Mac from the chip: nothing is
// measured, and the thresholds are rules of thumb. A size alone is taken for a model that isn't a mixture of
// experts. "Runs slowly" and "runs well" say what to expect, not how many tokens a second (the benchmark measures
// that).
export type Fit = "good" | "tight" | "slow" | "too-big";
export function fitFor(model: number | Pick<CatalogModel, "sizeGb" | "mixture">, memory: ModelMemory): Fit {
  const { sizeGb, mixture = false } = typeof model === "number" ? { sizeGb: model } : model;
  const need = neededGb(sizeGb);
  if (memory.kind === "unified") {
    const budget = modelBudgetGb(memory);
    if (need > budget) return "too-big";
    if (!mixture && memory.gbPerSecond && sizeGb > quickGb(memory.gbPerSecond)) return "slow";
    return need <= budget * 0.8 ? "good" : "tight";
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
  if (memory.kind === "unified") return "it fits, but this chip takes a while to go through a model this large: expect it to be slow.";
  if (memory.kind === "gpu") return "it doesn't fit in the graphics card's memory, so part of it runs on the processor: expect it to be slow.";
  return memory.intelMac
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
