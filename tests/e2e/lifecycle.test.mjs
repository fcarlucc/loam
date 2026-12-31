// What `npm run dev` does with Ollama: starts it, and stops it however the app ends (Ctrl+C, terminal closed,
// Next crashing, the launcher killed), leaving no process behind. Each way of running Ollama is tested:
//   - Homebrew's service, the real one (needs the formula, a Mac);
//   - `ollama serve` under the launcher, the real one (needs the `ollama` command);
//   - `ollama serve` under the launcher, with a stand-in for the command: runs anywhere, CI included;
//   - an Ollama that was already running: left running, its models unloaded.
// The first two restart the real Ollama, so they skip when it is already running: you may be using it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { findOllama } from "../../scripts/ollama.mjs";
import { canConnect, exited, freePort, PACKAGED, startApp, waitFor } from "./helpers/app.mjs";
import { startFakeOllama } from "./helpers/fake-ollama.mjs";
import { apiClient } from "./helpers/http.mjs";

const REAL_URL = process.env.OLLAMA_HOST_URL ?? "http://localhost:11434";
const STAND_IN = fileURLToPath(new URL("./helpers/fake-ollama-bin.mjs", import.meta.url));
const LONG = { timeout: 180_000 };

// brew's word for the service: "started", "stopped", "none" (never started), "error"; null without brew/ollama.
function brewOllamaStatus() {
  const r = spawnSync("brew", ["services", "list"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const line = r.stdout.split("\n").find((l) => /^ollama\s/.test(l));
  return line ? line.trim().split(/\s+/)[1] : null;
}

async function up(url) {
  try {
    return (await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

function descendants(pid) {
  const out = spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout.trim();
  const children = out ? out.split("\n").map(Number) : [];
  return children.flatMap((c) => [c, ...descendants(c)]);
}

// The command line of a process ("" once it is gone).
const commandOf = (pid) => spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const apps = []; // everything started here, for cleanup

// A test that fails midway must not leave its app (and Ollama) running for the next one.
async function killLeftovers(flavour) {
  for (const app of apps) {
    const pids = [app.child.pid, ...app.tree, ...descendants(app.child.pid)];
    if (!pids.some(alive)) continue;
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    await waitFor(() => !pids.some(alive), { timeout: 10_000, what: "leftover processes to die" });
    flavour?.stopByHand?.();
  }
}

const ctrlC = (app) => process.kill(-app.child.pid, "SIGINT"); // the terminal signals the whole foreground job

// One way of running Ollama under the launcher. `prepare` returns why to skip, if so.
const flavours = [
  {
    name: "Homebrew's service",
    mode: "brew",
    url: REAL_URL,
    async prepare() {
      const status = brewOllamaStatus();
      if (status === null) return "Homebrew's ollama service isn't installed";
      if (status === "started" || (await up(REAL_URL))) return "Ollama is already running (these tests would stop it)";
    },
    env: () => ({ LOAM_OLLAMA: "brew" }),
    stopped: (how) => assert.notEqual(brewOllamaStatus(), "started", `${how}: brew still lists the ollama service as started`),
    stopByHand: () => spawnSync("brew", ["services", "stop", "ollama"], { stdio: "ignore" }),
    killable: true,
    startByHand: () => assert.equal(spawnSync("brew", ["services", "start", "ollama"], { stdio: "ignore" }).status, 0),
  },
  {
    name: "`ollama serve`, the real command",
    mode: "serve",
    url: REAL_URL,
    async prepare() {
      if (!findOllama({ ...process.env, LOAM_OLLAMA_BIN: "" })) return "there is no `ollama` command";
      if (brewOllamaStatus() === "started" || (await up(REAL_URL))) return "Ollama is already running (these tests would stop it)";
    },
    env: () => ({ LOAM_OLLAMA: "serve", LOAM_OLLAMA_BIN: "" }),
  },
  {
    name: "`ollama serve`, a stand-in command",
    mode: "serve",
    url: null, // a free port, picked in prepare
    async prepare() {
      this.url = `http://127.0.0.1:${await freePort()}`;
    },
    env: () => ({ LOAM_OLLAMA_BIN: STAND_IN }), // the mode is worked out: a command, and nothing running
    killable: true,
  },
];

after(async () => {
  await killLeftovers();
  for (const app of apps) await app.cleanup();
});

for (const flavour of flavours) {
  describe(`npm run dev with ${flavour.name}`, () => {
    let skipReason = null;

    // Starts the app like `npm run dev`, in its own process group like a job started from a terminal.
    async function startManaged(options = {}) {
      const app = await startApp({ manageOllama: true, detached: true, ollamaUrl: flavour.url, ...options, env: { ...flavour.env(), ...options.env } });
      apps.push(app);
      if (app.port !== null) await app.ready(120_000);
      return app;
    }

    async function ollamaReady(app) {
      await waitFor(() => up(flavour.url), { timeout: 60_000, what: `Ollama to start\n${app.output}` });
      app.tree = descendants(app.child.pid);
      assert.ok(app.tree.length >= 1, "next should be running under dev.mjs");
    }

    // What must be true after the app ends, however it ended.
    async function expectAllStopped(app, how, { log = true } = {}) {
      assert.ok(await exited(app.child, 20_000), `${how}: dev.mjs is still running`);
      await waitFor(async () => !(await canConnect("127.0.0.1", app.port)), { timeout: 10_000, what: `port ${app.port} to be released (${how})` });
      await waitFor(() => app.tree.every((pid) => !alive(pid)), { timeout: 10_000, what: `every process started by dev.mjs to exit (${how})` });
      await waitFor(async () => !(await up(flavour.url)), { timeout: 15_000, what: `Ollama to stop (${how})` });
      flavour.stopped?.(how);
      if (log) assert.match(app.output, /Ollama stopped\./, `${how}: dev.mjs didn't report stopping Ollama:\n${app.output}`);
    }

    before(async () => {
      skipReason = (await flavour.prepare()) ?? null;
    });
    after(async () => {
      if (!skipReason && (await up(flavour.url))) flavour.stopByHand?.();
    });
    afterEach(() => killLeftovers(flavour));

    it("starts Ollama and the app on the loopback, and Ctrl+C stops both", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const app = await startManaged();
      await ollamaReady(app);
      assert.match(app.output, /Starting Ollama/);
      // `next dev` names the address it listens on; the package's command says where to open the app (that it
      // listens on the loopback only is checked in tests/package).
      if (PACKAGED) await waitFor(() => app.output.includes(`Open http://127.0.0.1:${app.port}`), { what: `the address to be announced\n${app.output}` });
      else assert.match(app.output, new RegExp(`Local:\\s+http://127\\.0\\.0\\.1:${app.port}`), "Next announces the loopback address");
      if (flavour.mode === "brew") assert.equal(brewOllamaStatus(), "started");
      const api = apiClient(app.url);
      const status = await api.json("/api/ollama/status");
      assert.equal(status.data.running, true);
      assert.equal(status.data.host, new URL(flavour.url).host);
      const engines = await api.json("/api/models");
      assert.equal(engines.data.engines.find((e) => e.builtin).supports.power, true, "the built-in Ollama can be started and stopped from the app");

      ctrlC(app);
      await expectAllStopped(app, "Ctrl+C");
    });

    it("the power switch in the sidebar stops and starts Ollama", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const app = await startManaged();
      await ollamaReady(app);
      await app.ready(60_000, ["/api/ollama/power"]);
      const api = apiClient(app.url);
      let res = await api.json("/api/ollama/power", { method: "POST", body: { action: "stop" } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.equal(res.data.running, false);
      assert.equal(await up(flavour.url), false);
      flavour.stopped?.("power switch");

      res = await api.json("/api/ollama/power", { method: "POST", body: { action: "start" } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      assert.equal(res.data.running, true);
      assert.equal(await up(flavour.url), true);
      app.tree = descendants(app.child.pid); // the Ollama started by the switch is one more process to see gone

      ctrlC(app);
      await expectAllStopped(app, "Ctrl+C after using the power switch");
    });

    it("stopped from the power switch, Ollama stays stopped when the app ends", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const app = await startManaged();
      await ollamaReady(app);
      await app.ready(60_000, ["/api/ollama/power"]);
      const res = await apiClient(app.url).json("/api/ollama/power", { method: "POST", body: { action: "stop" } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      ctrlC(app);
      await expectAllStopped(app, "Ctrl+C with Ollama switched off");
    });

    it("closing the terminal stops Ollama and leaves no process behind", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const app = await startManaged();
      await ollamaReady(app);
      // The terminal is gone: its pipes are closed and the shell sends SIGHUP to the job's process group.
      app.child.stdout.destroy();
      app.child.stderr.destroy();
      process.kill(-app.child.pid, "SIGHUP");
      await expectAllStopped(app, "terminal closed", { log: false });
    });

    it("if Next crashes, Ollama is still stopped", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const app = await startManaged();
      await ollamaReady(app);
      // The app's server: the next CLI under dev.mjs; under the package's command the built server, which
      // renames its process.
      const next = app.tree.find((pid) => (PACKAGED ? /^next-server|[/\\]server\.js$/ : /next[/\\]dist[/\\]bin[/\\]next/).test(commandOf(pid)));
      assert.ok(next, "the next CLI runs under dev.mjs");
      process.kill(next, "SIGKILL");
      await expectAllStopped(app, "next crashed");
    });

    it("picks the next free port when the usual one is taken", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      const taken = await freePort();
      const blocker = net.createServer();
      blocker.listen(taken, "127.0.0.1");
      await once(blocker, "listening");
      try {
        const app = await startManaged({ port: null, env: { PORT: String(taken) } });
        const match = await waitFor(() => /Open http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(app.output), { what: `dev.mjs to announce its port\n${app.output}` });
        app.port = Number(match[1]);
        // A later one, among those the launcher tries. Which one exactly is the business of the unit tests
        // (tests/unit/ports.test.mjs): here the next port may be in use by the system.
        assert.ok(app.port > taken && app.port < taken + 50, `port ${app.port} after ${taken}`);
        await app.ready(120_000);
        await ollamaReady(app);
        ctrlC(app);
        await expectAllStopped(app, "Ctrl+C on the next free port");
      } finally {
        blocker.close();
      }
    });

    it("an Ollama left running from before is restarted, and still stopped at the end", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      if (!flavour.startByHand) return t.skip("only a service can be left running by an earlier session");
      flavour.startByHand();
      await waitFor(() => up(flavour.url), { timeout: 60_000, what: "Ollama to start by hand" });
      const app = await startManaged();
      await ollamaReady(app);
      assert.match(app.output, /already running/);
      ctrlC(app);
      await expectAllStopped(app, "Ctrl+C after a leftover Ollama");
    });

    it("if the launcher itself is killed, Ollama is still stopped", LONG, async (t) => {
      if (skipReason) return t.skip(skipReason);
      if (!flavour.killable) return t.skip("the stand-in command shows the same");
      const app = await startManaged();
      await ollamaReady(app);
      const ollamaPids = app.tree.filter((pid) => /ollama-keeper\.mjs|fake-ollama-bin\.mjs/.test(commandOf(pid)));
      if (flavour.mode === "serve") assert.ok(ollamaPids.length >= 2, "the keeper and Ollama run under dev.mjs");
      const serverPids = app.tree.filter((pid) => !ollamaPids.includes(pid));
      assert.ok(serverPids.length >= 1, "and so does the app's server");
      process.kill(app.child.pid, "SIGKILL"); // no handler runs: nothing in dev.mjs can stop Ollama now
      await waitFor(async () => !(await up(flavour.url)), { timeout: 30_000, what: "Ollama to stop after the launcher was killed" });
      if (flavour.stopped) await waitFor(() => brewOllamaStatus() !== "started", { timeout: 15_000, what: "brew to list the service as stopped" });
      await waitFor(() => ollamaPids.every((pid) => !alive(pid)), { timeout: 10_000, what: "the keeper and Ollama to exit" });
      // The app's server isn't left alone either, holding the port and the database.
      await waitFor(() => serverPids.every((pid) => !alive(pid)), { timeout: 15_000, what: "the app's server to exit" });
      assert.equal(await canConnect("127.0.0.1", app.port), false, "the port is free again");
    });
  });
}

describe("npm run dev with a folder chosen for the models", () => {
  let folder;
  before(() => (folder = mkdtempSync(join(tmpdir(), "loam-disk-"))));
  after(() => rmSync(folder, { recursive: true, force: true }));
  afterEach(() => killLeftovers());

  it("changes folder while it runs, says when it is gone, and stops Ollama even if killed", LONG, async () => {
    const url = `http://127.0.0.1:${await freePort()}`;
    const app = await startApp({ manageOllama: true, detached: true, ollamaUrl: url, env: { LOAM_OLLAMA_BIN: STAND_IN, OLLAMA_MODELS: "" } });
    apps.push(app);
    await app.ready(120_000, ["/api/ollama/storage", "/api/ollama/power", "/api/ollama/status", "/api/ollama/pull"]);
    await waitFor(() => up(url), { timeout: 60_000, what: `Ollama to start\n${app.output}` });
    const api = apiClient(app.url);
    const put = (value) => api.json("/api/ollama/storage", { method: "PUT", body: { folder: value } });
    const power = (action) => api.json("/api/ollama/power", { method: "POST", body: { action } });

    const first = (await api.json("/api/ollama/storage")).data;
    assert.equal(first.applies, "live");
    assert.equal(first.folder, null, "this computer's models, until the user chooses");

    // A folder that can't be used changes nothing, and Ollama goes on.
    assert.equal((await put(join(folder, "nowhere"))).status, 400);
    assert.equal(await up(url), true);

    const disk = join(folder, "disk");
    mkdirSync(disk);
    const changed = await put(disk);
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal(changed.data.folder, disk);
    assert.equal(await up(url), true);
    assert.ok(existsSync(join(disk, ".served")), "Ollama runs on the folder");

    // The folder goes away: nothing is downloaded to what is left, and Ollama isn't started without it.
    assert.equal((await power("stop")).status, 200);
    renameSync(disk, `${disk}-away`);
    assert.match((await api.json("/api/ollama/status")).data.problem, /isn't there/);
    assert.equal((await api.json("/api/ollama/pull", { method: "POST", body: { name: "fake:latest" } })).status, 409);
    const refused = await power("start");
    assert.equal(refused.status, 500);
    assert.match(refused.data.error, /isn't there/);
    assert.equal(await up(url), false);
    assert.equal(existsSync(disk), false, "the folder isn't made again");

    // Back to this computer without the disk, then to the disk again.
    const own = await put(null);
    assert.equal(own.status, 200, JSON.stringify(own.data));
    assert.equal(own.data.folder, null);
    assert.equal(await up(url), true);
    renameSync(`${disk}-away`, disk);
    assert.equal((await put(disk)).status, 200);

    app.tree = descendants(app.child.pid);
    process.kill(app.child.pid, "SIGKILL");
    await waitFor(async () => !(await up(url)), { timeout: 15_000, what: "Ollama to stop" });
    await waitFor(() => app.tree.every((pid) => !alive(pid)), { timeout: 15_000, what: "every process to exit" });
  });
});

describe("npm run dev with an Ollama that was already running", () => {
  let ollama;
  before(async () => {
    ollama = await startFakeOllama();
  });
  after(() => ollama.close());
  afterEach(() => killLeftovers());

  it("uses it, leaves it running, and unloads its models on exit", LONG, async () => {
    // No `ollama` command either: the app must not need one for an Ollama that is up.
    const app = await startApp({ manageOllama: true, detached: true, ollamaUrl: ollama.url, env: { LOAM_OLLAMA_BIN: "/nowhere/ollama" } });
    apps.push(app);
    await app.ready(120_000);
    app.tree = descendants(app.child.pid);
    assert.match(app.output, /Ollama is already running/);
    assert.doesNotMatch(app.output, /Starting Ollama/);

    const api = apiClient(app.url);
    const engines = await api.json("/api/models");
    assert.equal(engines.data.engines.find((e) => e.builtin).supports.power, false, "an Ollama the app didn't start has no power switch");
    const refused = await api.json("/api/ollama/power", { method: "POST", body: { action: "stop" } });
    assert.equal(refused.status, 400);

    ollama.loaded.set("fake:latest", new Date(Date.now() + 300_000).toISOString());
    ollama.loaded.set("thinker:latest", new Date(Date.now() + 300_000).toISOString());
    ctrlC(app);
    assert.ok(await exited(app.child, 20_000), "dev.mjs is still running");
    await waitFor(() => app.tree.every((pid) => !alive(pid)), { timeout: 10_000, what: "every process started by dev.mjs to exit" });
    assert.equal(await up(ollama.url), true, "the Ollama that was already running is still running");
    assert.equal(ollama.loaded.size, 0, "its models were unloaded");
    assert.match(app.output, /its 2 models were unloaded from memory/);
  });

  it("with --no-ollama nothing is touched, not even the models in memory", LONG, async () => {
    const app = await startApp({ detached: true, ollamaUrl: ollama.url });
    apps.push(app);
    await app.ready(120_000);
    app.tree = descendants(app.child.pid);
    ollama.loaded.set("fake:latest", new Date(Date.now() + 300_000).toISOString());
    ctrlC(app);
    assert.ok(await exited(app.child, 20_000), "dev.mjs is still running");
    assert.equal(ollama.loaded.size, 1, "the model is still in memory");
    assert.doesNotMatch(app.output, /Ollama/);
    ollama.loaded.clear();
  });
});
