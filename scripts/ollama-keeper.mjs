// Runs `ollama serve` for the launcher and makes sure it never outlives it: node ollama-keeper.mjs <ollama>
//
// The launcher holds this process's standard input open. When the launcher goes away, however it goes
// (Ctrl+C, a closed terminal, a crash, kill -9), that pipe closes, and Ollama is stopped. So is it on SIGTERM,
// which is how the launcher asks. Ctrl+C and a closed terminal also arrive here as signals: they are ignored,
// the launcher decides when Ollama stops (after Next).
import { spawn } from "node:child_process";

const bin = process.argv[2];
const say = (msg) => {
  try {
    console.error(`\x1b[35m[loam]\x1b[0m ${msg}`);
  } catch {}
};
// Once the terminal is gone, writing to it fails: that must never break the shutdown path.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});

// A process group of its own: the terminal's signals don't reach Ollama directly, and the models it runs as
// processes of its own can be ended with it.
const child = spawn(bin, ["serve"], { stdio: ["ignore", "ignore", "pipe"], detached: true });

// Ollama logs every request: only the last lines are kept, to show why it stopped if it does so on its own.
let tail = [];
child.stderr.setEncoding("utf8");
child.stderr.on("data", (text) => {
  tail = [...tail, ...text.split("\n").filter(Boolean)].slice(-8);
});

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  // Ollama normally stops within a second. If it doesn't, end its whole group.
  setTimeout(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  }, 5000).unref();
}

child.on("error", (e) => {
  say(`Could not run ${bin}: ${e.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (!stopping) {
    say(`Ollama stopped on its own (${signal ?? `exit code ${code}`}).${tail.length ? `\n${tail.join("\n")}` : ""}`);
  }
  // Whatever Ollama left running in its group goes with it.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {}
  process.exit(stopping ? 0 : (code ?? 1));
});

process.on("SIGTERM", stop);
process.on("SIGINT", () => {});
process.on("SIGHUP", () => {});
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.on("error", stop);
process.stdin.resume();
