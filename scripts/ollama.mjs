// How the launcher (scripts/dev.mjs) starts and stops Ollama, which depends on how Ollama is installed:
//
//   brew      Homebrew's formula on a Mac: its service is restarted, and stopped on exit.
//   serve     an `ollama` command and nothing running yet: `ollama serve` runs under the launcher, and is
//             ended on exit, also when the launcher is killed outright (see ollama-keeper.mjs).
//   external  an Ollama that was already running (the Ollama app, a system service on Linux): it isn't the
//             launcher's to stop, so on exit its models are unloaded instead, which frees the memory.
//   none      --no-ollama: Ollama is left exactly as it is.
//
// If the user has chosen another folder for the models (scripts/model-storage.mjs), Ollama is run as in `serve`
// whenever it is Loam's to start: Homebrew's service can't be told about a folder.
//
// The mode is chosen by looking at the machine; LOAM_OLLAMA=brew|serve|external forces one, and
// LOAM_OLLAMA_BIN names the `ollama` command when it isn't on the PATH.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderState, readChoice, serveEnv, stateMessage } from "./model-storage.mjs";

const KEEPER = fileURLToPath(new URL("./ollama-keeper.mjs", import.meta.url));
const WATCH = fileURLToPath(new URL("./ollama-watch.mjs", import.meta.url));
const UNLOAD = fileURLToPath(new URL("./ollama-unload.mjs", import.meta.url));
const FORCED = ["brew", "serve", "external"];
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export const isLoopbackUrl = (url) => LOOPBACK.has(parse(url)?.hostname.toLowerCase() ?? "");

// The address Homebrew's service listens on (the same rule as isHomebrewOllamaUrl in lib/engines/presets.ts).
export function isHomebrewUrl(url) {
  const u = parse(url);
  return !!u && LOOPBACK.has(u.hostname.toLowerCase()) && u.port === "11434" && (u.pathname === "/" || u.pathname === "");
}

// Is Homebrew's ollama formula installed? Its folder is looked up directly: asking `brew` takes a second.
export function brewFormulaInstalled(platform = process.platform, env = process.env) {
  if (platform !== "darwin") return false;
  return [env.HOMEBREW_PREFIX, "/opt/homebrew", "/usr/local"].some((prefix) => prefix && existsSync(join(prefix, "opt", "ollama")));
}

// The `ollama` command: LOAM_OLLAMA_BIN, the PATH, then the places installers put it.
export function findOllama(env = process.env, platform = process.platform) {
  if (env.LOAM_OLLAMA_BIN) return existsSync(env.LOAM_OLLAMA_BIN) ? env.LOAM_OLLAMA_BIN : null;
  const name = platform === "win32" ? "ollama.exe" : "ollama";
  const dirs = [
    ...(env.PATH ?? "").split(delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    join(os.homedir(), ".local", "bin"),
    "/Applications/Ollama.app/Contents/Resources",
  ];
  for (const dir of dirs) if (dir && existsSync(join(dir, name))) return join(dir, name);
  return null;
}

// Which mode fits: `disabled` is --no-ollama, `forced` is LOAM_OLLAMA, `brew` whether Homebrew's formula is
// installed, `up` whether something answers at `url` already, `bin` the `ollama` command if there is one.
// `folder` is whether the user has chosen a folder for the models.
export function chooseMode({ disabled, forced, url, brew, up, bin, folder = false }) {
  if (disabled) return "none";
  if (forced) return forced;
  if (folder && brew && bin && isHomebrewUrl(url)) return "serve"; // start() stops the service first
  if (brew && isHomebrewUrl(url)) return "brew";
  if (up) return "external";
  if (bin && isLoopbackUrl(url)) return "serve";
  return "external";
}

// Is it certain that this computer has no Ollama? Only then may the page say that one must be installed: an
// address on another machine, or an Ollama that is merely stopped, is a different matter.
export const ollamaMissing = ({ url, brew, bin }) => isLoopbackUrl(url) && !brew && !bin;

export async function isUp(url) {
  try {
    return (await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

// Runs a command to its end, out of reach of the terminal: a second Ctrl+C while Ollama is being stopped would
// otherwise end the very command that stops it. Resolves to whether it went well, and what it printed.
function runApart(command, args, { timeout } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], detached: true, timeout });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text) => (output += text));
    child.on("error", () => resolve({ ok: false, output }));
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });
}

const exited = (child) => child.exitCode !== null || child.signalCode !== null;

// Signalling 0 only asks. A process of another user is none of ours either.
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Every launcher that uses Homebrew's service leaves a file here named after its watcher and itself:
// loam-watch-<watcher's pid>-<launcher's pid>.
const watchFile = (dir, watcher, launcher) => join(dir, `loam-watch-${watcher}-${launcher}`);

// Waits for the watchers whose launcher is gone: they are stopping the service, and a service started now would be
// stopped by them a moment later. One whose launcher still runs is left alone, and so is one that takes longer
// than `timeout` (its number may by now belong to another program). Files left by a crash are cleared.
export async function earlierWatchers({ dir = os.tmpdir(), timeout = 20_000, every = 100, isAlive = alive, onWait = () => {} } = {}) {
  const pending = () =>
    readdirSync(dir).filter((name) => {
      const match = /^loam-watch-(\d+)-(\d+)$/.exec(name);
      if (!match) return false;
      if (isAlive(Number(match[1]))) return !isAlive(Number(match[2]));
      rmSync(join(dir, name), { force: true });
      return false;
    });
  const deadline = Date.now() + timeout;
  try {
    for (let first = true; pending().length && Date.now() < deadline; first = false) {
      if (first) onWait();
      await new Promise((r) => setTimeout(r, every));
    }
  } catch {} // a folder that can't be read must not keep the app from starting
}

// Can the folder of the models be chosen in the app? "live": Ollama only has to be started again. "restart": Loam
// has to be, as Homebrew's service is in use. "no": Ollama isn't started by Loam, or how was forced.
export const storageSupport = ({ mode, forced, bin }) => (mode === "serve" ? "live" : mode === "brew" && !forced && bin ? "restart" : "no");

// Sets up Ollama for one run of the launcher. `log` prints a line for the user, `isUp` is replaceable in tests.
export async function createOllama({ url, disabled, log, isUp: up = isUp }) {
  const forcedRaw = process.env.LOAM_OLLAMA?.trim().toLowerCase();
  if (forcedRaw && !FORCED.includes(forcedRaw)) {
    log(`LOAM_OLLAMA=${process.env.LOAM_OLLAMA} isn't one of ${FORCED.join(", ")}: ignored.`);
  }
  const forced = FORCED.includes(forcedRaw) ? forcedRaw : undefined;
  const bin = findOllama();
  const brew = brewFormulaInstalled();
  // The chosen folder, or why there is none to be used: { choice } or { choice, error }. Read again at every start
  // of Ollama, as the app may have changed it.
  function storage() {
    try {
      const choice = readChoice();
      const error = choice && stateMessage(folderState(choice), choice.folder);
      return error ? { choice, error } : { choice };
    } catch (e) {
      return { choice: null, error: e.message };
    }
  }
  const chosen = disabled ? { choice: null } : storage();
  const folder = !!(chosen.choice || chosen.error);
  let mode = chooseMode({ disabled, forced, url, brew, up: disabled || forced ? false : await up(url), bin, folder });

  let keeper = null; // the process that runs `ollama serve`
  let watch = null; // brew mode: the process that stops the service if this one is killed outright
  let control = null; // { server, dir, path }: how the app asks for a start or a stop
  // Is `ollama serve` run in place of Homebrew's service, for the sake of the folder?
  const replacing = folder && mode === "serve" && !forced && brew && isHomebrewUrl(url);
  let done = false; // stopped for good: the launcher is exiting

  const brewService = (action, stdio = "inherit") => spawnSync("brew", ["services", action, "ollama"], { stdio }).status === 0;

  // Runs `ollama serve`. Returns what kept it from being started, for the user, or null.
  function serve() {
    if (keeper && !exited(keeper)) return null;
    const refused = (message) => {
      log(message);
      return message;
    };
    if (!isLoopbackUrl(url)) return refused(`${url} is on another machine: Ollama is only ever started on this one.`);
    if (!bin) return refused("Could not find the `ollama` command: install Ollama, or set LOAM_OLLAMA_BIN to where it is.");
    const { choice, error } = storage();
    // Never with the models of this computer instead: they would look like the others had gone.
    if (error) return refused(error);
    const u = new URL(url);
    // Ollama binds where OLLAMA_HOST says: the address the app uses, which is on this machine.
    const host = `${u.hostname === "localhost" ? "127.0.0.1" : u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
    const child = spawn(process.execPath, [KEEPER, bin], { stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, ...serveEnv(choice, { homebrew: replacing }), OLLAMA_HOST: host } });
    child.stdin.on("error", () => {});
    child.on("error", () => {});
    child.on("exit", () => {
      if (keeper === child) keeper = null;
    });
    keeper = child;
    return null;
  }

  // Ends `ollama serve` and resolves once it is gone. The keeper does the work: it also escalates to a kill.
  function endServe() {
    const child = keeper;
    if (!child || exited(child)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 10_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve(true);
      });
      child.kill("SIGTERM");
    });
  }

  // The app's power switch (app/api/ollama/power) reaches the launcher here, in serve mode: a socket in a
  // folder only this user can open, one JSON line in, one out. Nothing listens on the network.
  function listen() {
    const dir = mkdtempSync(join(os.tmpdir(), "loam-"));
    const path = process.platform === "win32" ? `\\\\.\\pipe\\loam-${process.pid}` : join(dir, "control.sock");
    const server = net.createServer((socket) => {
      let text = "";
      socket.on("error", () => {});
      socket.on("data", async (chunk) => {
        text += chunk;
        if (!text.includes("\n")) return;
        let action;
        try {
          action = JSON.parse(text).action;
        } catch {}
        let reply = { ok: false, error: "Invalid action" };
        if (done) reply = { ok: false, error: "The app is shutting down" };
        else if (action === "start") {
          const error = serve();
          reply = error ? { ok: false, error } : { ok: true };
        }
        else if (action === "stop") reply = (await endServe()) ? { ok: true } : { ok: false, error: "Ollama didn't stop" };
        socket.end(`${JSON.stringify(reply)}\n`);
      });
    });
    server.on("error", () => {});
    server.listen(path);
    server.unref();
    control = { server, dir, path };
  }

  // With a folder chosen, Homebrew's service makes way for the `ollama serve` that uses it. Loam treats that service
  // as its own anyway: without the folder it would restart it now, and stop it on exit.
  async function replaceService() {
    await earlierWatchers({ onWait: () => log("Waiting for the Ollama of the previous session to stop…") });
    if (!(await up(url))) return;
    log("Stopping Homebrew's Ollama: it can't use the folder you chose for the models…");
    await runApart("brew", ["services", "stop", "ollama"]);
    for (let i = 0; i < 25 && (await up(url)); i++) await new Promise((r) => setTimeout(r, 200));
    if (await up(url)) mode = "external"; // some other Ollama
  }

  async function start() {
    if (replacing) await replaceService();
    if (folder && mode !== "serve" && mode !== "none") log("The folder you chose for the models isn't used: this Ollama isn't started by Loam. Quit it and start Loam again.");
    if (mode === "brew") {
      await earlierWatchers({ onWait: () => log("Waiting for the Ollama of the previous session to stop…") });
      // The file is named after the watcher, which therefore can't be told its name in advance.
      watch = spawn(process.execPath, [WATCH, os.tmpdir(), String(process.pid)], { stdio: ["pipe", "ignore", "ignore"], detached: true });
      watch.on("error", () => {});
      watch.stdin.on("error", () => {});
      try {
        if (watch.pid) writeFileSync(watchFile(os.tmpdir(), watch.pid, process.pid), "", { flag: "wx", mode: 0o600 });
      } catch {}
      watch.unref();
      if (await up(url)) log("Ollama was already running (maybe left over from a previous session): restarting it.");
      log("Starting Ollama…");
      if (!brewService("restart")) log("Could not start Ollama via brew: the app will start anyway, use the button in the UI.");
    } else if (mode === "serve") {
      listen();
      if (chosen.choice && !chosen.error) log(`Models are in ${chosen.choice.folder}.`);
      if (!chosen.error) log("Starting Ollama…");
      serve();
      if (!folder && process.platform === "linux" && existsSync("/usr/share/ollama/.ollama/models") && !existsSync(join(os.homedir(), ".ollama", "models"))) {
        log("Models downloaded by Ollama's system service are stored for that service only: start it (sudo systemctl start ollama) to use them.");
      }
    } else if (mode === "external") {
      log(
        (await up(url))
          ? "Ollama is already running: the app uses it and leaves it running, and unloads its models on exit."
          : "Ollama isn't running, and there is no `ollama` command to start it with: start it yourself.",
      );
    }
  }

  // What Next needs to know (see lib/ollama-power.ts): how the power switch works here, if it does.
  function env() {
    const support = { LOAM_OLLAMA_STORAGE: storageSupport({ mode, forced, bin }) };
    if (mode === "serve") return { ...support, LOAM_OLLAMA_POWER: "launcher", LOAM_OLLAMA_CONTROL: control?.path ?? "", LOAM_OLLAMA_URL: url };
    // Homebrew's service can be switched from the app whoever started it.
    return { ...support, LOAM_OLLAMA_POWER: mode === "brew" || brew ? "brew" : "none", ...(ollamaMissing({ url, brew, bin }) ? { LOAM_OLLAMA_MISSING: "1" } : {}) };
  }

  // Frees the memory of an Ollama that stays up. On this machine only: a remote one may serve other people.
  const UNLOADING = [process.execPath, [UNLOAD, url], { timeout: 8000 }];
  function unloaded(output) {
    const count = Number(output?.trim());
    if (count > 0) log(`Ollama keeps running; ${count === 1 ? "its model was" : `its ${count} models were`} unloaded from memory.`);
  }

  function cleanup() {
    if (!control) return;
    control.server.close();
    rmSync(control.dir, { recursive: true, force: true });
    control = null;
  }

  // Stops Ollama as the launcher exits and waits until it is gone. Safe to call more than once.
  async function stop() {
    if (done) return;
    done = true;
    if (mode === "brew") {
      log("Stopping Ollama…"); // brew takes a few seconds, and a silent wait looks like a hang
      // Not on the terminal, on purpose: brew aborts if it can't print to a closed one.
      const { ok: stopped } = await runApart("brew", ["services", "stop", "ollama"]);
      log(stopped ? "Ollama stopped." : "Could not stop Ollama: run `brew services stop ollama`.");
      watch?.stdin.end(stopped ? "done\n" : ""); // without it, it tries once more: a new launcher waits for it
    } else if (mode === "serve") {
      log((await endServe()) ? "Ollama stopped." : "Could not stop Ollama: end the `ollama serve` process by hand.");
    } else if (mode === "external" && isLoopbackUrl(url)) {
      unloaded((await runApart(...UNLOADING)).output);
    }
    cleanup();
  }

  // The same from an exit handler, where nothing can be awaited: the keeper ends `ollama serve` on its own.
  function stopNow() {
    if (done) return;
    done = true;
    if (mode === "brew") {
      if (brewService("stop", "ignore")) watch?.stdin.write("done\n"); // or the watcher would stop it a second time
    } else if (mode === "serve") keeper?.kill("SIGTERM");
    else if (mode === "external" && isLoopbackUrl(url)) {
      const [command, args, options] = UNLOADING;
      unloaded(spawnSync(command, args, { ...options, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).stdout);
    }
    cleanup();
  }

  return {
    get mode() {
      return mode;
    },
    start,
    env,
    stop,
    stopNow,
  };
}
