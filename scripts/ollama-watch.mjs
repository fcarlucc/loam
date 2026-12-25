// Stops Homebrew's Ollama service if the launcher goes away without doing it (kill -9): the service belongs to
// the system, so nothing else would. The launcher holds this process's standard input open and writes "done"
// to it once it has stopped the service itself; an input that ends without it means the launcher was killed.
//
// The launcher leaves a file in a folder (first argument) named after this process and itself (second argument). A
// launcher started meanwhile finds it and waits for this process to end (see earlierWatchers in
// scripts/ollama.mjs), or its Ollama would be the one stopped here.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
let said = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => (said += text));
let ended = false;
const end = () => {
  if (ended) return;
  ended = true;
  if (!said.includes("done")) spawnSync("brew", ["services", "stop", "ollama"], { stdio: "ignore" });
  try {
    const [folder, launcher] = process.argv.slice(2);
    rmSync(join(folder, `loam-watch-${process.pid}-${launcher}`), { force: true });
  } catch {}
  process.exit(0);
};
process.stdin.on("end", end).on("close", end).on("error", end);
// The terminal's signals are for the launcher, which decides when Ollama stops.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});
