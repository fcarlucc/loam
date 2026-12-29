// What `npm run dev` (scripts/dev.mjs) and the `loam` command (scripts/cli.mjs) share: Ollama is started
// before the app's server and stopped after it, however the server ends.
// On every exit (Ctrl+C, terminal closed, crash) Ollama is stopped, if this is what started it; an Ollama
// that was already running has its models unloaded instead. How depends on the install: see scripts/ollama.mjs.
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createOllama } from "./ollama.mjs";

const OLLAMA_URL = process.env.OLLAMA_HOST_URL ?? "http://localhost:11434";

// Once the terminal is gone, writing to it fails: that must never break the shutdown path.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
export const log = (msg) => {
  try {
    console.log(`\x1b[35m[loam]\x1b[0m ${msg}`);
  } catch {}
};

const PARENT_WATCH = fileURLToPath(new URL("./parent-watch.mjs", import.meta.url));

// Starts Ollama (unless `noOllama`), then the app's server, `node <args>` with `options`, and ties their ends
// together. `server(env)` returns those two, once Ollama is up.
//
// The server runs in a process group of its own: if it is killed outright, what it started lives on and keeps
// the port, and the group is how that is found and ended. The terminal's signals then reach this process only,
// which passes them on. Should this process be killed outright, the server ends by itself (parent-watch.mjs).
//
// `onCrash({ code, signal })` is called, and waited for, if the server ends without having been asked to.
// Returns { child, stop, stopping }: `stop(code)` ends everything, and this process with that exit code;
// `stopping()` says whether the end has been asked for already.
// The dev server asks the npm registry for the latest version of Next once a page is open, and has no setting against it.
// It takes the registry's address from here: this one is refused by `fetch` itself, before any connection.
export const NO_VERSION_CHECK = { npm_config_registry: "http://127.0.0.1:9/" };

export async function launch({ noOllama = false, server, onCrash = async () => {} }) {
  const ollama = await createOllama({ url: OLLAMA_URL, disabled: noOllama, log });
  // Should this process end in a way not foreseen below, Ollama is still stopped.
  process.on("exit", () => ollama.stopNow());

  // Pass the signal on to the server and wait for it to exit, then stop Ollama.
  // `next dev` only shuts down cleanly on SIGINT/SIGTERM (on SIGHUP it dies and leaves its server
  // process running), so a closed terminal is passed on as SIGTERM. If it doesn't stop within 5s, kill it.
  let child = null;
  let stopping = null; // { code } once the end has been asked for
  function shutdown(signal, code) {
    if (stopping) return;
    stopping = { code };
    // Nothing runs yet: Ollama was still starting. The code below sees it and goes no further.
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal === "SIGHUP" ? "SIGTERM" : signal);
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }
  }
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => shutdown(sig));
  const finish = (code) => ollama.stop().finally(() => process.exit(code));

  await ollama.start();
  // Next.js would otherwise send anonymous usage data to Vercel: everything stays on this machine.
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: process.env.NEXT_TELEMETRY_DISABLED ?? "1", ...ollama.env(), LOAM_PARENT_PIPE: "3" };
  const { args, options } = await server(env);
  if (stopping) {
    await finish(stopping.code ?? 0);
    return { child, stop: () => {}, stopping: () => true };
  }
  child = spawn(process.execPath, ["--import", pathToFileURL(PARENT_WATCH).href, ...args], {
    ...options,
    stdio: [...options.stdio, "pipe"], // the pipe parent-watch.mjs listens to
    detached: true,
  });
  child.stdio[3].on("error", () => {});

  child.on("error", (e) => {
    console.error(`The app's server could not be started: ${e.message}`);
    void finish(1);
  });
  child.on("exit", (code, signal) => {
    // Killed by a signal (crash, kill -9) the server couldn't stop what it had started: end what is left of
    // its group. On any other exit it has already done so itself, and the group is empty.
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
    // An end that nobody asked for is a failure, also when a signal caused it and
    // there is no exit code, or when the server says all went well (0).
    if (stopping) return void finish(stopping.code ?? code ?? 0);
    void Promise.resolve(onCrash({ code, signal })).catch(() => {}).then(() => finish(code || 1));
  });
  return { child, stop: (code) => shutdown("SIGTERM", code), stopping: () => !!stopping };
}
