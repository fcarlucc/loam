import { statfs } from "node:fs/promises";
import { defaultFolder, folderState, listDisks, readChoice, stateMessage } from "../scripts/model-storage.mjs";
import { engineConfig } from "./engines";
import { BUILTIN_OLLAMA_ID } from "./engines/presets";
import { canPowerOllama } from "./ollama-power";
import type { ModelStorage } from "./types";

// The folder the models are kept in, as the app shows and changes it (scripts/model-storage.mjs has the rules).

// Whether a folder can be chosen here: the launcher says (storageSupport in scripts/ollama.mjs). Without a launcher
// (`npm start`) nothing would start Ollama on it, nor if the app has been pointed at some other Ollama.
export function storageApplies(): ModelStorage["applies"] {
  const value = process.env.LOAM_OLLAMA_STORAGE;
  if (value !== "live" && value !== "restart") return "no";
  const ollama = engineConfig(BUILTIN_OLLAMA_ID);
  return ollama && canPowerOllama(ollama.baseUrl) ? value : "no";
}

// The choice and what is wrong with it, if anything.
function chosen() {
  try {
    const choice = readChoice();
    return { choice, problem: choice && stateMessage(folderState(choice), choice.folder) };
  } catch (e) {
    return { choice: null, problem: e instanceof Error ? e.message : String(e) };
  }
}

// Why Ollama can't have its models now, or null. Only where the choice counts.
export const storageProblem = () => (storageApplies() === "live" ? chosen().problem : null);

// Was a folder chosen that a start from here would ignore? Then Ollama must not be started: the models of this
// computer would show up in place of the others.
export const storageIgnored = () => {
  if (storageApplies() !== "no") return false;
  const { choice, problem } = chosen();
  return !!(choice || problem);
};

async function freeBytes(folder: string) {
  try {
    const { bavail, bsize } = await statfs(/* turbopackIgnore: true */ folder);
    return bavail * bsize;
  } catch {
    return null;
  }
}

export async function modelStorage(): Promise<ModelStorage> {
  const { choice, problem } = chosen();
  const own = defaultFolder();
  const disks = await Promise.all(listDisks().map(async (disk) => ({ ...disk, freeBytes: await freeBytes(disk.path) })));
  return {
    applies: storageApplies(),
    folder: choice?.folder ?? null,
    external: choice?.external ?? false,
    defaultFolder: own,
    problem,
    freeBytes: problem ? null : await freeBytes(choice?.folder ?? own),
    disks,
  };
}
