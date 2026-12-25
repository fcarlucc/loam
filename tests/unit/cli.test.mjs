// The `loam` command's own decisions: its options, the browser, and what it makes of the registry's answer.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkUpdate, compareVersions, openCommand, parseArgs } from "../../scripts/cli.mjs";

describe("the options of the loam command", () => {
  it("runs the app and opens the browser when nothing is asked", () => {
    assert.deepEqual(parseArgs([]), { port: undefined, open: true, noOllama: false, action: "run" });
  });
  it("reads the port in every spelling, and refuses what isn't one", () => {
    for (const args of [["-p", "4000"], ["--port", "4000"], ["--port=4000"]]) assert.equal(parseArgs(args).port, 4000);
    for (const args of [["-p"], ["-p", "abc"], ["--port="], ["--port", "0"], ["--port", "70000"], ["--port", "30.5"]]) {
      assert.match(parseArgs(args).error, /^Not a port/, args.join(" "));
    }
  });
  it("can leave the browser and Ollama alone", () => {
    assert.equal(parseArgs(["--no-open"]).open, false);
    assert.equal(parseArgs([], { BROWSER: "none" }).open, false);
    assert.equal(parseArgs(["--no-ollama"]).noOllama, true);
  });
  it("refuses an option it doesn't know, a hostname included: the app stays on this computer", () => {
    assert.match(parseArgs(["-H", "0.0.0.0"]).error, /Unknown option: -H/);
  });
});

it("the browser is opened with the system's own command", () => {
  assert.deepEqual(openCommand("darwin", "http://localhost:3000"), ["open", ["http://localhost:3000"]]);
  assert.deepEqual(openCommand("linux", "http://localhost:3000"), ["xdg-open", ["http://localhost:3000"]]);
});

describe("--check-update", () => {
  const ask = (reply, current = "0.2.0") => checkUpdate({ current, name: "loam-ai", fetchFn: async () => reply });
  const version = (v) => ({ ok: true, status: 200, json: async () => ({ version: v }) });

  it("compares versions as numbers, not as text", () => {
    assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
    assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
    assert.equal(compareVersions("0.2.0", "1.0.0"), -1);
  });
  it("says there is a newer version only when there is", async () => {
    assert.match((await ask(version("0.3.0"))).message, /Loam 0\.3\.0 is available \(this is 0\.2\.0\)/);
    assert.match((await ask(version("0.2.0"))).message, /is the latest version/);
    assert.match((await ask(version("0.1.0"))).message, /is the latest version/);
  });
  it("never prints what the registry says unless it is a version", async () => {
    assert.equal((await ask(version("\u001b[31mrun this"))).ok, false);
    assert.equal((await ask(version("0.3.0\u001b[31m run this"))).ok, false);
    assert.equal((await ask(version(undefined))).ok, false);
  });
  it("without a connection, says that Loam doesn't need one", async () => {
    const result = await checkUpdate({ fetchFn: async () => Promise.reject(new Error("offline")) });
    assert.equal(result.ok, false);
    assert.match(result.message, /Loam itself needs no connection/);
  });
});
