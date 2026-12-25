// The `loam` command: starts the app that the npm package carries already built (see scripts/pack.mjs),
// reachable from this machine only, with Ollama started before it and stopped after it like `npm run dev`
// does (scripts/launch.mjs). Chats are kept in the system's folder for app data, whatever folder the command
// is run from, so they stay where they are when the package is updated.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, log } from "./launch.mjs";
import { freePort, portTaken } from "./ports.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const { name: PACKAGE, version: VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const HOST = "127.0.0.1"; // this computer only

const HELP = `Loam ${VERSION}: a private workspace for local AI models.

Usage: loam [options]

  -p, --port <number>   the port to listen on (default: 3000, or the next free one)
      --no-open         don't open the browser
      --no-ollama       leave Ollama alone: don't start it, don't stop it
      --check-update    ask the npm registry whether a newer version exists, and exit
  -v, --version         print the version
  -h, --help            print this help

Loam listens on this computer only. It starts Ollama if it has to, and stops it on exit if it started it.
Your chats are kept in the system's folder for app data (LOAM_DATA_DIR chooses another).

To update:  npx ${PACKAGE}@latest      (or: npm install -g ${PACKAGE}@latest)`;

// What the command line asks for, or an error to print. Exported for the tests.
export function parseArgs(argv, env = {}) {
  const options = { port: undefined, open: true, noOllama: false, action: "run" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") options.action = "help";
    else if (a === "-v" || a === "--version") options.action = "version";
    else if (a === "--check-update") options.action = "check-update";
    else if (a === "--no-open") options.open = false;
    else if (a === "--no-ollama") options.noOllama = true;
    else if (a === "-p" || a === "--port" || a.startsWith("--port=")) {
      const value = a.startsWith("--port=") ? a.slice("--port=".length) : argv[++i];
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: `Not a port: ${value ?? "(nothing)"}` };
      options.port = port;
    } else return { error: `Unknown option: ${a}` };
  }
  // BROWSER=none is how other tools are told the same thing.
  if (env.BROWSER === "none") options.open = false;
  return options;
}

// The data folder chosen in the environment, if any, as a full path. The server runs in the package's own folder:
// left relative, LOAM_DATA_DIR=./chats would mean a folder in there, which the next update deletes.
export function dataDirEnv(env, cwd = process.cwd()) {
  const names = ["LOAM_DATA_DIR", "OLLAMA_WRAP_DATA_DIR"].filter((name) => env[name]);
  return Object.fromEntries(names.map((name) => [name, resolve(cwd, env[name])]));
}

// The command that opens a page in the user's browser on this system.
export function openCommand(platform, url) {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["cmd", ["/c", "start", "", url]];
  return ["xdg-open", [url]];
}

// 1 when `a` is the newer version, -1 when `b` is, 0 when they are the same. Plain x.y.z, as Loam's are.
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}

// The one request Loam ever makes to the internet on its own machinery, and only when asked to with
// --check-update: the latest version's number, from the npm registry the user's npm is set to.
export async function checkUpdate({ registry, current = VERSION, name = PACKAGE, fetchFn = fetch } = {}) {
  const base = (registry || "https://registry.npmjs.org").replace(/\/+$/, "");
  try {
    const res = await fetchFn(`${base}/${name}/latest`, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
    if (res.status === 404) return { ok: false, message: `${name} isn't on the registry at ${base}.` };
    if (!res.ok) return { ok: false, message: `The registry at ${base} answered ${res.status}.` };
    const latest = (await res.json())?.version;
    if (typeof latest !== "string" || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(latest)) return { ok: false, message: `The registry at ${base} didn't say which version is the latest.` };
    return compareVersions(latest, current) > 0
      ? { ok: true, latest, message: `Loam ${latest} is available (this is ${current}). To update: npx ${name}@latest` }
      : { ok: true, latest, message: `Loam ${current} is the latest version.` };
  } catch {
    return { ok: false, message: `Couldn't reach the registry at ${base}. Loam itself needs no connection.` };
  }
}

// How long the app may take to answer the first time. It takes about a second; a slow disk or a computer just
// switched on may need many more, but one that hasn't answered by then never will.
const START_TIMEOUT = 60_000;

// Waits until the app answers at `url`: "ready", "exited" if its server ended first, or "timeout".
export async function waitForApp(url, child, { timeout = START_TIMEOUT, every = 100, fetchFn = fetch } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return "exited";
    try {
      // A server that accepts the connection and then says nothing must not hold this past the deadline.
      const signal = AbortSignal.timeout(Math.max(1, Math.min(2000, deadline - Date.now())));
      if ((await fetchFn(`${url}/api/system`, { signal })).ok) return "ready";
    } catch {}
    await new Promise((r) => setTimeout(r, every));
  }
  return "timeout";
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv, process.env);
  if (options.error) {
    console.error(`${options.error}\n\n${HELP}`);
    process.exit(2);
  }
  if (options.action === "help") return console.log(HELP);
  if (options.action === "version") return console.log(VERSION);
  if (options.action === "check-update") {
    const result = await checkUpdate({ registry: process.env.npm_config_registry });
    console.log(result.message);
    process.exit(result.ok ? 0 : 1);
  }
  if (!existsSync(SERVER)) {
    console.error("The built app isn't here. From a clone of the repository use `npm run dev`; the package with the app built is made by `npm run pack`.");
    process.exit(1);
  }

  // Said before Ollama is started for nothing. Whatever is there could also answer in the app's place.
  if (options.port && (await portTaken(options.port))) {
    console.error(`Port ${options.port} is in use. Choose another with --port, or leave it out: Loam finds a free one.`);
    process.exit(1);
  }

  let port;
  let url;
  let child = null;
  let early = ""; // what the server prints before it answers: shown only if it never does
  let ready = false;

  // Why it didn't start, as far as it is known. The server's errors are on the terminal already.
  function explain(how) {
    const said = early.trim();
    console.error(
      [
        `Loam didn't start: its server ${how}.`,
        ...(said ? [`What it said:\n${said}`] : []),
        `Node.js ${process.versions.node}, ${process.platform} ${process.arch}, port ${port}. If it happens again: https://github.com/fcarlucc/loam/issues`,
      ].join("\n"),
    );
  }

  log(`Loam ${VERSION}`);
  const launched = await launch({
    noOllama: options.noOllama,
    async server(env) {
      port = options.port ?? (await freePort(Number(process.env.PORT) || 3000));
      // One address, the one the server listens on: the same is checked, announced and opened. "localhost" could
      // also lead to another program, listening on this port of the computer's IPv6 address.
      url = `http://${HOST}:${port}`;
      return {
        args: [SERVER],
        options: { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], env: { ...env, ...dataDirEnv(env), NODE_ENV: "production", PORT: String(port), HOSTNAME: HOST } },
      };
    },
    async onCrash({ code, signal }) {
      if (ready) return console.error(`Loam's server ended unexpectedly (${signal ?? `exit code ${code}`}).`);
      // Its last words may still be on their way.
      if (child && !child.stdout.readableEnded) await Promise.race([once(child.stdout, "end"), new Promise((r) => setTimeout(r, 500))]);
      explain(signal ? `was ended by ${signal}` : `stopped with exit code ${code}`);
    },
  });
  child = launched.child;
  if (!child) return; // Ctrl+C while Ollama was starting

  child.stdout.on("data", (chunk) => {
    if (ready) process.stdout.write(chunk);
    else early += chunk;
  });
  child.stdout.on("error", () => {});
  const timeout = Number(process.env.LOAM_START_TIMEOUT) * 1000 || START_TIMEOUT;
  const outcome = await waitForApp(url, child, { timeout });
  if (outcome === "exited") return; // onCrash says why, unless it was Ctrl+C
  if (outcome === "timeout") {
    explain(`didn't answer at ${url} within ${timeout / 1000} seconds`);
    launched.stop(1); // the server, which still runs, and Ollama
    return;
  }
  // Ctrl+C just as it came up: it still answered, but there is nothing to open any more.
  if (launched.stopping()) return;
  ready = true;
  // Next's greeting is left out, but not what Loam itself had to say: that the chats have moved, for one, if a
  // page left open in the browser made the server open the database this early.
  for (const line of early.split("\n")) if (line.startsWith("[loam]")) console.log(line);
  log(`Open ${url}   (Ctrl+C to quit)`);
  if (options.open && process.stdout.isTTY) {
    const [command, args] = openCommand(process.platform, url);
    try {
      spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
    } catch {}
  }
}
