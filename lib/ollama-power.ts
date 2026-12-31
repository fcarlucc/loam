import { execFile } from "node:child_process";
import net from "node:net";
import type { Engine } from "./engines/types";
import { isHomebrewOllamaUrl, isLoopbackUrl } from "./engines/presets";

// Starting and stopping Ollama from the app. How depends on how Ollama is installed, which the launcher
// works out (scripts/ollama.mjs) and passes on in the environment:
//   brew      through Homebrew's service, on a Mac
//   launcher  the launcher runs `ollama serve` itself: it is asked over its control socket
//   none      the app can't: Ollama was already running (the Ollama app, a system service), or isn't installed
export type PowerKind = "brew" | "launcher" | "none";

export function powerKind(): PowerKind {
  const kind = process.env.LOAM_OLLAMA_POWER;
  if (kind === "brew" || kind === "launcher" || kind === "none") return kind;
  // Started without the launcher (`npm start`): Homebrew's service is the one thing that can be reached.
  return process.platform === "darwin" ? "brew" : "none";
}

const portOf = (url: string) => {
  const u = new URL(url);
  return u.port || (u.protocol === "https:" ? "443" : "80");
};

// Can the Ollama at this address be started and stopped? Only the one the launcher or Homebrew manages:
// with any other address the switch would start or stop the wrong Ollama.
export function canPowerOllama(url: string): boolean {
  const kind = powerKind();
  if (kind === "brew") return isHomebrewOllamaUrl(url);
  if (kind !== "launcher") return false;
  const managed = process.env.LOAM_OLLAMA_URL;
  if (!managed || !process.env.LOAM_OLLAMA_CONTROL) return false;
  try {
    return isLoopbackUrl(url) && isLoopbackUrl(managed) && portOf(url) === portOf(managed);
  } catch {
    return false;
  }
}

function brew(action: "start" | "stop") {
  return new Promise<void>((resolve, reject) => {
    execFile(
      "brew",
      ["services", action, "ollama"],
      { env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } },
      (err, _out, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()),
    );
  });
}

// One JSON line to the launcher, one back: { ok } or { ok: false, error }.
function askLauncher(action: "start" | "stop") {
  return new Promise<void>((resolve, reject) => {
    const socket = net.connect(process.env.LOAM_OLLAMA_CONTROL ?? "");
    let text = "";
    const fail = () => reject(new Error("Could not reach the launcher that runs Ollama"));
    socket.setTimeout(15_000, () => socket.destroy(new Error("timeout")));
    socket.on("error", fail);
    socket.on("connect", () => socket.write(`${JSON.stringify({ action })}\n`));
    socket.on("data", (chunk) => (text += chunk));
    socket.on("end", () => {
      try {
        const reply = JSON.parse(text) as { ok?: boolean; error?: string };
        if (reply.ok) resolve();
        else reject(new Error(reply.error ?? "Something went wrong"));
      } catch {
        fail();
      }
    });
  });
}

// Asks for a start or a stop; the caller then waits until Ollama answers, or stops answering.
export function powerOllama(action: "start" | "stop") {
  return powerKind() === "launcher" ? askLauncher(action) : brew(action);
}

export class TookTooLong extends Error {}

// The same, and waits until the engine answers (or stops answering). Returns its status.
export async function switchOllama(engine: Engine, action: "start" | "stop") {
  await powerOllama(action);
  const running = action === "start";
  const deadline = Date.now() + (running ? 20000 : 8000);
  while (Date.now() < deadline) {
    const status = await engine.status();
    if (status.running === running) return status;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new TookTooLong(running ? "Ollama didn't start within 20 seconds" : "Ollama didn't stop within 8 seconds");
}
