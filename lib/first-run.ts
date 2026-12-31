import { CATALOG, type CatalogModel, catalogFor, catalogModel, type Fit, fitFor, type ModelMemory } from "./catalog.ts";
import type { EngineModels, ModelChoice } from "./types";

// Where someone who has no chats yet stands, and so what the empty chat should help with. Null when there is
// nothing to help with: a model is there, or they have chats and know their way.
//   no-engine  the launcher looked for Ollama and didn't find it, and no other engine answers
//   stopped    an engine is set up but doesn't answer; `canStart` when the app can start it
//   no-models  `engine` answers and has no model; `canDownload` when the app can fetch one for it
export type FirstRun =
  | { state: "no-engine" }
  | { state: "stopped"; engine: EngineModels | undefined; canStart: boolean }
  | { state: "no-models"; engine: EngineModels; canDownload: boolean };

// A model that only makes embeddings can't chat: with nothing else installed, there is still no model.
const canChat = (model: string) => !/embed/i.test(model);

// `engines` and `chats` (how many are saved) are null until they are known: nothing is said before that, or a
// guide would flash by at every start. `ollamaMissing` is true only when the launcher knows it, never a guess.
export function firstRun({ engines, chats, ollamaMissing }: { engines: EngineModels[] | null; chats: number | null; ollamaMissing: boolean }): FirstRun | null {
  if (!engines || chats === null || chats > 0) return null;
  if (engines.some((e) => e.models.some(canChat))) return null;
  const online = engines.filter((e) => e.online);
  if (online.length > 0) {
    const engine = online.find((e) => e.supports.pull) ?? online[0];
    return { state: "no-models", engine, canDownload: engine.supports.pull };
  }
  // Another engine that was added on purpose is there to be started, even without Ollama.
  const others = engines.filter((e) => !e.builtin);
  if (ollamaMissing && others.length === 0) return { state: "no-engine" };
  const engine = (ollamaMissing ? undefined : engines.find((e) => e.builtin)) ?? others[0] ?? engines[0];
  return { state: "stopped", engine, canStart: !!engine?.supports.power };
}

// Two models to start with on this computer: a small one that is quick to download and to answer, and the
// largest that should run well. One when they are the same, or when nothing should run well.
const QUICK_GB = 3;
export function starterModels(memory: ModelMemory, catalog: CatalogModel[] = CATALOG): { quick: CatalogModel; best: CatalogModel | null } {
  const bySize = [...catalogFor(memory, catalog)].sort((a, b) => a.sizeGb - b.sizeGb);
  const good = bySize.filter((m) => fitFor(m, memory) === "good");
  const quick = good.filter((m) => m.sizeGb <= QUICK_GB).at(-1) ?? good[0] ?? bySize[0];
  // A model for one kind of work isn't where to start.
  const best = good.filter((m) => m.sizeGb > quick.sizeGb && m.goodFor.includes("chat")).at(-1) ?? null;
  return { quick, best };
}

// The model a new user starts with, when several are there and none was chosen before: the largest that should
// run well on this computer; if none does, the smallest that at least fits without being slow, then the smallest. A model whose size its engine doesn't tell comes after
// those that are known. Null when none can chat.
export type SizedModel = ModelChoice & { bytes?: number | null };
export function suggestModel(models: SizedModel[], memory: ModelMemory): ModelChoice | null {
  const chat = models.filter((m) => canChat(m.model));
  const known = chat.filter((m) => m.bytes).sort((a, b) => a.bytes! - b.bytes!);
  const fitting = (fit: Fit) => known.filter((m) => fitFor({ sizeGb: m.bytes! / 1e9, mixture: catalogModel(m.model)?.mixture }, memory) === fit);
  const pick = fitting("good").at(-1) ?? fitting("tight")[0] ?? known[0] ?? chat[0];
  return pick ? { engine: pick.engine, model: pick.model } : null;
}
