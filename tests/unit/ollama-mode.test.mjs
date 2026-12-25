// How the launcher decides what to do with Ollama (scripts/ollama.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { brewFormulaInstalled, chooseMode, findOllama, isHomebrewUrl, isLoopbackUrl } from "../../scripts/ollama.mjs";

const DEFAULT = "http://localhost:11434";
const base = { disabled: false, forced: undefined, url: DEFAULT, brew: false, up: false, bin: null };

test("--no-ollama wins over everything", () => {
  assert.equal(chooseMode({ ...base, disabled: true, forced: "serve", brew: true, up: true, bin: "/bin/ollama" }), "none");
});

test("LOAM_OLLAMA forces a mode, whatever the machine looks like", () => {
  for (const forced of ["brew", "serve", "external"]) assert.equal(chooseMode({ ...base, forced, brew: true, up: true, bin: "/bin/ollama" }), forced);
});

test("Homebrew's service is used when its formula is installed, also when Ollama is already up", () => {
  assert.equal(chooseMode({ ...base, brew: true }), "brew");
  assert.equal(chooseMode({ ...base, brew: true, up: true, bin: "/opt/homebrew/bin/ollama" }), "brew");
});

test("Homebrew's service only manages the default address", () => {
  assert.equal(chooseMode({ ...base, brew: true, url: "http://127.0.0.1:11500", bin: "/opt/homebrew/bin/ollama" }), "serve");
  assert.equal(chooseMode({ ...base, brew: true, url: "http://127.0.0.1:11500", up: true }), "external");
});

test("an Ollama that is already running is never the launcher's to stop", () => {
  assert.equal(chooseMode({ ...base, up: true, bin: "/usr/local/bin/ollama" }), "external");
});

test("with an `ollama` command and nothing running, the launcher runs `ollama serve`", () => {
  assert.equal(chooseMode({ ...base, bin: "/usr/local/bin/ollama" }), "serve");
  assert.equal(chooseMode({ ...base, bin: "/usr/local/bin/ollama", url: "http://[::1]:11434" }), "serve");
});

test("an Ollama on another machine is never started from here", () => {
  assert.equal(chooseMode({ ...base, bin: "/usr/local/bin/ollama", url: "http://192.168.1.20:11434" }), "external");
});

test("without Ollama at all there is nothing to start", () => {
  assert.equal(chooseMode(base), "external");
});

test("loopback and Homebrew addresses", () => {
  for (const url of ["http://localhost:11434", "http://127.0.0.1:11434/", "http://[::1]:11434"]) assert.equal(isHomebrewUrl(url), true, url);
  for (const url of ["http://localhost:11435", "http://192.168.1.20:11434", "http://localhost:11434/v1", "nonsense"]) assert.equal(isHomebrewUrl(url), false, url);
  assert.equal(isLoopbackUrl("http://LOCALHOST:1234"), true);
  assert.equal(isLoopbackUrl("http://example.com"), false);
  assert.equal(isLoopbackUrl("nonsense"), false);
});

test("the `ollama` command: LOAM_OLLAMA_BIN, else the PATH", () => {
  assert.equal(findOllama({ LOAM_OLLAMA_BIN: process.execPath }), process.execPath);
  assert.equal(findOllama({ LOAM_OLLAMA_BIN: "/nowhere/ollama", PATH: process.env.PATH }), null, "a wrong LOAM_OLLAMA_BIN isn't papered over");
});

test("Homebrew's formula is a Mac thing", () => {
  assert.equal(brewFormulaInstalled("linux", { HOMEBREW_PREFIX: "/" }), false);
});
