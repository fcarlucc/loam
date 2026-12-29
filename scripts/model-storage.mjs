// Where Ollama keeps its models, when the user has chosen a folder in the app: an external disk, usually, to
// carry the models from one computer to another. It is an option: with no choice made there is no file, and
// Ollama is started exactly as it would be without any of this.
//
// The choice is a small file in Loam's data folder and not a row of the database: the launcher needs it before
// the app's server exists, and a path of this computer has no place in a backup. The app writes it
// (lib/storage.ts), the launcher (scripts/ollama.mjs) reads it each time it starts Ollama.
//
// The comments in the calls tell the build that these are no files of the project.
import { accessSync, constants, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const CHOICE_FILE = "models.json";
// The folder made on a disk, or in a folder, that has other things in it.
export const SUBFOLDER = "ollama-models";

// Loam's data folder: the same rule as lib/data-dir.ts, which the packaged launcher can't import (a test compares them).
export function dataDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const chosen = env.LOAM_DATA_DIR || env.OLLAMA_WRAP_DATA_DIR;
  if (chosen) return chosen;
  if (platform === "darwin") return path.posix.join(home, "Library", "Application Support", "Loam");
  if (platform === "win32") return path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "Loam");
  const base = env.XDG_DATA_HOME && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.posix.join(home, ".local", "share");
  return path.posix.join(base, "loam");
}

// Where an Ollama run by this user keeps models unless told otherwise.
export const homeFolder = (home = os.homedir()) => path.join(home, ".ollama", "models");

// The choice: { folder, external }, or null for "Ollama's own folder". `external` is whether the folder was on
// another disk than the user's home when it was chosen (see folderState). A file that can't be made sense of
// is an error, not "no choice": that would quietly bring back the models of this computer.
export function readChoice(env = process.env) {
  let text;
  try {
    text = readFileSync(/* turbopackIgnore: true */ path.join(dataDir(env), CHOICE_FILE), "utf8");
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    throw new Error(`Loam can't read which folder your models are in (${e.code ?? "error"}).`);
  }
  try {
    const { folder, external } = JSON.parse(text);
    if (typeof folder === "string" && path.isAbsolute(folder)) return { folder, external: external === true };
  } catch {}
  throw new Error(`The file that says where your models are, ${CHOICE_FILE} in Loam's data folder, is damaged: choose the folder again.`);
}

export function writeChoice(choice, env = process.env) {
  const dir = dataDir(env);
  const file = path.join(dir, CHOICE_FILE);
  if (!choice) return rmSync(/* turbopackIgnore: true */ file, { force: true });
  mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true, mode: 0o700 });
  // Whole or not at all: the launcher may read it at any moment.
  const part = `${file}.${process.pid}.part`;
  writeFileSync(/* turbopackIgnore: true */ part, `${JSON.stringify(choice)}\n`, { mode: 0o600 });
  renameSync(/* turbopackIgnore: true */ part, file);
}

const denied = (e) => e.code === "EACCES" || e.code === "EPERM" || e.code === "EROFS";
const deviceOf = (folder) => statSync(/* turbopackIgnore: true */ folder).dev;

// Can the chosen folder be used now? "ok", "missing" (the disk isn't connected) or "denied". Nothing is created.
// A folder that was on another disk and now is on the home's own is "missing" too: it is what a disk that was
// pulled out can leave behind, and models downloaded there would end up on this computer.
export function folderState({ folder, external }, { home = os.homedir(), device = deviceOf } = {}) {
  try {
    if (!statSync(/* turbopackIgnore: true */ folder).isDirectory()) return "missing";
    if (external && device(folder) === device(home)) return "missing";
    readdirSync(/* turbopackIgnore: true */ folder);
    accessSync(/* turbopackIgnore: true */ folder, constants.R_OK | constants.W_OK | constants.X_OK);
    return "ok";
  } catch (e) {
    return denied(e) ? "denied" : "missing";
  }
}

export function stateMessage(state, folder) {
  if (state === "missing") return `Your models are in ${folder}, which isn't there. Connect the disk and try again, or go back to the models on this computer.`;
  if (state === "denied") return `Loam isn't allowed to use ${folder}. Check its permissions (on a Mac: System Settings, Privacy & Security, Files and Folders).`;
  return null;
}

// What is in a folder, as far as Ollama is concerned: "empty", "models" (a store of Ollama's), "partial" (the
// files of models without the list of what they are, as an interrupted copy leaves) or "other".
function contents(folder) {
  // Hidden files don't count: every system leaves some of its own on a disk.
  const names = readdirSync(/* turbopackIgnore: true */ folder).filter((name) => !name.startsWith("."));
  const manifests = names.includes("manifests") || names.includes("manifests-v2");
  if (manifests && names.includes("blobs")) return "models";
  if (names.includes("blobs") || manifests) return "partial";
  return names.length ? "other" : "empty";
}

// Works out which folder to use from the one the user points at, and makes it if need be: a store of Ollama's or
// an empty folder is used as it is; on a disk, or in a folder with other things in it, a subfolder is.
// Returns { folder, external }, or throws an Error with a message for the user.
export function prepareFolder(given, { home = os.homedir(), device = deviceOf } = {}) {
  if (typeof given !== "string" || !path.isAbsolute(given) || given.includes("\0")) throw new Error("Write the folder's full path, like /Volumes/Disk/models.");
  let folder = path.resolve(given);
  try {
    if (!statSync(/* turbopackIgnore: true */ folder).isDirectory()) throw new Error("That is a file, not a folder.");
    const isDisk = device(folder) !== device(path.dirname(folder));
    let has = contents(folder);
    if (has === "other" || (has === "empty" && isDisk)) {
      folder = path.join(folder, SUBFOLDER);
      mkdirSync(/* turbopackIgnore: true */ folder, { recursive: true });
      has = contents(folder);
      if (has === "other") throw new Error(`${folder} has other files in it. Choose an empty folder.`);
    }
    if (has === "partial") throw new Error(`The models in ${folder} are incomplete, as if a copy had been interrupted. Finish the copy, or choose another folder.`);
    accessSync(/* turbopackIgnore: true */ folder, constants.R_OK | constants.W_OK | constants.X_OK);
    return { folder, external: device(folder) !== device(home) };
  } catch (e) {
    if (!e.code) throw e;
    if (e.code === "ENOENT" || e.code === "ENOTDIR") throw new Error("That folder doesn't exist. Is the disk connected?");
    if (denied(e)) throw new Error(stateMessage("denied", folder));
    throw new Error(`That folder can't be used (${e.code}).`);
  }
}

// Where each system shows the disks that are plugged in.
export function diskFolders(platform = process.platform, user = os.userInfo().username) {
  if (platform === "darwin") return ["/Volumes"];
  if (platform === "linux") return [`/media/${user}`, `/run/media/${user}`, "/mnt"];
  return [];
}

// The connected disks that can be written to, without the computer's own.
export function listDisks({ roots = diskFolders(), home = os.homedir(), device = deviceOf } = {}) {
  const disks = [];
  for (const root of roots) {
    let names = [];
    try {
      names = readdirSync(/* turbopackIgnore: true */ root).filter((name) => !name.startsWith("."));
    } catch {}
    for (const name of names) {
      const disk = path.join(root, name);
      try {
        // On a Mac the system's own disk is a link here. A folder that is no disk is on the same one as its parent.
        if (!lstatSync(/* turbopackIgnore: true */ disk).isDirectory() || device(disk) === device(root) || device(disk) === device(home)) continue;
        accessSync(/* turbopackIgnore: true */ disk, constants.W_OK);
        disks.push({ name, path: disk });
      } catch {}
    }
  }
  return disks;
}

// What `ollama serve` is started with. In a chosen folder Ollama's clean-up is turned off: at startup it deletes the
// files no model refers to, which is what a copy still under way looks like. The same setting makes it keep the old
// files of a model that is updated; deleting a model from the app still frees its space. `homebrew`: this runs in
// place of Homebrew's service, which sets the two options that make long chats take less memory.
export function serveEnv(choice, { homebrew = false, env = process.env } = {}) {
  return {
    ...(homebrew ? { OLLAMA_FLASH_ATTENTION: env.OLLAMA_FLASH_ATTENTION ?? "1", OLLAMA_KV_CACHE_TYPE: env.OLLAMA_KV_CACHE_TYPE ?? "q8_0" } : {}),
    ...(choice ? { OLLAMA_MODELS: choice.folder, OLLAMA_NOPRUNE: env.OLLAMA_NOPRUNE ?? "1" } : {}),
  };
}
