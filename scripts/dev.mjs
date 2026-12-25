// Starts Ollama, then Next (reachable from this machine only).
// On every exit (Ctrl+C, terminal closed, crash) it stops Ollama, if it is the one that started it; an Ollama
// that was already running has its models unloaded instead. How depends on the install: see scripts/ollama.mjs.
// With --no-ollama it only starts Next, leaving Ollama alone.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import { createOllama } from "./ollama.mjs";

const require = createRequire(import.meta.url);
const OLLAMA_URL = process.env.OLLAMA_HOST_URL ?? "http://localhost:11434";

const args = process.argv.slice(2).filter((a) => a !== "--no-ollama");

// Once the terminal is gone, writing to it fails: that must never break the shutdown path.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
const log = (msg) => {
  try {
    console.log(`\x1b[35m[loam]\x1b[0m ${msg}`);
  } catch {}
};

const ollama = await createOllama({ url: OLLAMA_URL, disabled: process.argv.includes("--no-ollama"), log });

// Something already answers on this port, on IPv4 or IPv6 localhost.
function portTaken(port) {
  const probe = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (taken) => {
        socket.destroy();
        resolve(taken);
      };
      socket.setTimeout(500, () => done(false));
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
    });
  // A port can also be held by something that accepts no connection (the local end of a connection going out,
  // on Linux): nothing answers there, yet Next could not listen on it. So try to listen, too.
  const bindable = new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
  return Promise.all([probe("127.0.0.1"), probe("::1"), bindable]).then(([v4, v6, free]) => v4 || v6 || !free);
}

// Next only checks the address it binds to (127.0.0.1), so a server on the same port elsewhere
// (e.g. another dev server on *:3000) would keep answering http://localhost. Pick a port nobody uses.
async function freePort(start) {
  for (let port = start; port < start + 50; port++) if (!(await portTaken(port))) return port;
  return start;
}

await ollama.start();

// The port passed with -p / --port, if any.
function portFromArgs() {
  const i = args.findIndex((a) => a === "-p" || a === "--port");
  if (i >= 0) return Number(args[i + 1]);
  const inline = args.find((a) => a.startsWith("--port="));
  return inline ? Number(inline.slice("--port=".length)) : undefined;
}

// Bind to localhost unless a hostname was passed explicitly: chats must not be reachable from the network.
const hasHost = args.some((a) => a === "-H" || a === "--hostname" || a.startsWith("--hostname="));
const extra = hasHost ? [] : ["-H", "127.0.0.1"];
let port = portFromArgs();
if (port === undefined) {
  port = await freePort(Number(process.env.PORT) || 3000);
  extra.push("-p", String(port));
  log(`Open http://localhost:${port}`);
}

const nextBin = require.resolve("next/dist/bin/next");
// Next.js would otherwise send anonymous usage data to Vercel: everything stays on this machine.
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: process.env.NEXT_TELEMETRY_DISABLED ?? "1", ...ollama.env() };
// Next gets a process group of its own. `next dev` runs the server in a child process: if the CLI is killed
// outright, that child lives on and keeps the port, and the group is how it is found and ended (see below).
// The terminal's signals then reach this script only, which passes them on.
const child = spawn(process.execPath, [nextBin, "dev", ...extra, ...args], { stdio: "inherit", env, detached: true });

// Pass the signal on to Next and wait for it to exit, then stop Ollama.
// `next dev` only shuts down cleanly on SIGINT/SIGTERM (on SIGHUP it dies and leaves its server
// process running), so a closed terminal is passed on as SIGTERM. If Next doesn't stop within 5s, kill it.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (child.exitCode === null) {
    child.kill(signal === "SIGHUP" ? "SIGTERM" : signal);
    setTimeout(() => child.kill("SIGKILL"), 5000).unref();
  }
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => shutdown(sig));

child.on("exit", (code) => {
  // Killed by a signal (crash, kill -9) the CLI couldn't stop its server process: end what is left of its
  // group. On any other exit it has already done so itself, and the group is empty.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {}
  void ollama.stop().finally(() => process.exit(code ?? 0));
});
// Should this script end any other way, Ollama is still stopped.
process.on("exit", () => ollama.stopNow());
