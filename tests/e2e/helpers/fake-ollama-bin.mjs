#!/usr/bin/env node
// Stands in for the `ollama` command in the lifecycle tests: `serve` runs the fake Ollama at OLLAMA_HOST
// until it is told to stop, like the real one. The launcher finds it through LOAM_OLLAMA_BIN.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeOllama } from "./fake-ollama.mjs";

if (process.argv[2] !== "serve") {
  console.error("this stand-in only knows `serve`");
  process.exit(2);
}
const port = Number((process.env.OLLAMA_HOST ?? "127.0.0.1:11434").split(":").pop());
const ollama = await startFakeOllama({ port });
// Which folder it was given, for the tests of that.
if (process.env.OLLAMA_MODELS) writeFileSync(join(process.env.OLLAMA_MODELS, ".served"), String(process.pid));
// A model in memory, as after a chat: stopping Ollama is what frees it.
ollama.loaded.set("fake:latest", new Date(Date.now() + 300_000).toISOString());
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    await ollama.close();
    process.exit(0);
  });
}
