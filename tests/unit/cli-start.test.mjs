// How the `loam` command starts the app's server, and what it does when that goes wrong. The real command runs,
// on a stand-in for the built app: a folder like the package's, whose server.js does what each test needs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { once } from "node:events";
import net from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { waitForApp } from "../../scripts/cli.mjs";
import { earlierWatchers } from "../../scripts/ollama.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LONG = { timeout: 60_000 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SERVERS = {
  works: `require("http").createServer((q, r) => r.end("{}")).listen(process.env.PORT, process.env.HOSTNAME);`,
  // Says where it was told to keep the chats, before it answers.
  tells: `console.log("Next.js greeting"); console.log("[loam] data in " + process.env.LOAM_DATA_DIR + " and " + process.env.OLLAMA_WRAP_DATA_DIR); require("http").createServer((q, r) => r.end("{}")).listen(process.env.PORT, process.env.HOSTNAME);`,
  // Answers only once it has been asked to stop, and takes a moment to do so.
  late: `const s = require("http").createServer((q, r) => r.end("{}")); process.on("SIGTERM", () => { s.listen(process.env.PORT, process.env.HOSTNAME); setTimeout(() => process.exit(0), 1000); }); setInterval(() => {}, 1000);`,
  // Ends by itself, as if all were well, once it has answered.
  leaves: `require("http").createServer((q, r) => r.end("{}")).listen(process.env.PORT, process.env.HOSTNAME); setTimeout(() => process.exit(0), 1500);`,
  fails: `console.log("the disk is full"); process.exit(3);`,
  // Accepts the connection and never says a word, and doesn't stop when it is asked to.
  hangs: `console.log("still thinking"); require("net").createServer(() => {}).listen(process.env.PORT, process.env.HOSTNAME); process.on("SIGTERM", () => {});`,
};

let dir;
const children = [];
before(() => {
  dir = mkdtempSync(join(tmpdir(), "loam-start-"));
  for (const [name, code] of Object.entries(SERVERS)) {
    const app = join(dir, name);
    mkdirSync(app);
    cpSync(join(ROOT, "scripts"), join(app, "scripts"), { recursive: true });
    cpSync(join(ROOT, "bin"), join(app, "bin"), { recursive: true });
    writeFileSync(join(app, "package.json"), JSON.stringify({ name: "loam-ai", version: "1.2.3" }));
    writeFileSync(join(app, "server.js"), `require("fs").writeFileSync(__dirname + "/pid", String(process.pid));\n${code}`);
  }
});
after(async () => {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await sleep(200);
  rmSync(dir, { recursive: true, force: true });
});

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function start(name, { args = [], env = {}, cwd } = {}) {
  const child = spawn(process.execPath, [join(dir, name, "bin", "loam.cjs"), "--no-ollama", "--no-open", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    cwd,
    env: { ...process.env, LOAM_DATA_DIR: join(dir, "data"), OLLAMA_WRAP_DATA_DIR: join(dir, "data"), ...env },
  });
  child.output = "";
  child.stdout.on("data", (d) => (child.output += d));
  child.stderr.on("data", (d) => (child.output += d));
  children.push(child);
  return child;
}
async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await sleep(50);
  }
  assert.fail(`waited too long for ${typeof what === "function" ? what() : what}`);
}
const serverPid = (name) => (existsSync(join(dir, name, "pid")) ? Number(readFileSync(join(dir, name, "pid"), "utf8")) : 0);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("starting the app", () => {
  it("announces the very address it checked, and Ctrl+C ends it with no error", LONG, async () => {
    const port = await freePort();
    const child = start("works", { args: ["-p", String(port)] });
    await until(() => child.output.includes("Open "), () => `the address\n${child.output}`);
    const url = /Open (\S+)/.exec(child.output)[1];
    assert.equal(url, `http://127.0.0.1:${port}`);
    assert.equal((await fetch(url)).status, 200);
    child.kill("SIGINT");
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
    assert.equal(alive(serverPid("works")), false);
  });

  it("a relative data folder is relative to where the command was typed, not to the package", LONG, async () => {
    const cwd = realpathSync(dir);
    const child = start("tells", { cwd, env: { LOAM_DATA_DIR: "./chats", OLLAMA_WRAP_DATA_DIR: "old" } });
    await until(() => child.output.includes("Open "), () => `the address\n${child.output}`);
    // What Loam said before it answered is shown; Next's own greeting isn't.
    assert.ok(child.output.includes(`[loam] data in ${join(cwd, "chats")} and ${join(cwd, "old")}`), child.output);
    assert.doesNotMatch(child.output, /greeting/);
    child.kill("SIGINT");
    await once(child, "exit");
  });

  it("asked to stop while it starts, it announces no address and opens nothing", LONG, async () => {
    const child = start("late");
    await until(() => serverPid("late"), "the server to start");
    await sleep(200);
    child.kill("SIGTERM");
    const [code] = await once(child, "close");
    assert.equal(code, 0);
    assert.doesNotMatch(child.output, /Open http/);
  });

  it("a server that stops at once: why, what it said, and a failure for whoever ran the command", LONG, async () => {
    const child = start("fails");
    const [code] = await once(child, "close");
    assert.notEqual(code, 0);
    assert.match(child.output, /Loam didn't start: its server stopped with exit code 3/);
    assert.match(child.output, /the disk is full/);
    assert.doesNotMatch(child.output, /Open http/);
  });

  it("a server that never answers is given up on, said so, and ended even if it won't stop", LONG, async () => {
    const child = start("hangs", { env: { LOAM_START_TIMEOUT: "1" } });
    const [code] = await once(child, "close");
    assert.equal(code, 1);
    assert.match(child.output, /its server didn't answer at http:\/\/127\.0\.0\.1:\d+ within 1 seconds/);
    assert.match(child.output, /still thinking/);
    assert.equal(alive(serverPid("hangs")), false, "nothing is left running");
  });

  it("a port in use is refused, whoever answers on it", LONG, async () => {
    // Another program that would pass for the app: it says yes to anything.
    const other = http.createServer((req, res) => res.end("{}")).listen(0, "127.0.0.1");
    await once(other, "listening");
    try {
      const { port } = other.address();
      const child = start("works", { args: ["--port", String(port)] });
      const [code] = await once(child, "close");
      assert.equal(code, 1);
      assert.match(child.output, new RegExp(`Port ${port} is in use`));
      assert.doesNotMatch(child.output, /Open http/);
    } finally {
      other.close();
    }
  });

  it("a server that crashes later ends the command with a failure", LONG, async () => {
    const child = start("works");
    await until(() => child.output.includes("Open "), () => `the address\n${child.output}`);
    process.kill(serverPid("works"), "SIGKILL");
    const [code] = await once(child, "exit");
    assert.equal(code, 1);
  });

  it("a server that ends by itself is a failure, even with exit code 0", LONG, async () => {
    const child = start("leaves");
    const [code] = await once(child, "close");
    assert.equal(code, 1);
    assert.match(child.output, /server ended unexpectedly \(exit code 0\)/);
  });

  it("if the command itself is killed outright, its server doesn't outlive it", LONG, async () => {
    const child = start("works");
    await until(() => child.output.includes("Open "), () => `the address\n${child.output}`);
    const pid = serverPid("works");
    assert.equal(alive(pid), true);
    child.kill("SIGKILL");
    await until(() => !alive(pid), "the server to end by itself");
  });
});

describe("Homebrew's service, with a stand-in for brew", { skip: process.platform === "win32" }, () => {
  // A launcher that uses `brew`, which notes when each command begins and ends. `stop` takes a second, and exits
  // with `stopStatus`. `then` is what the launcher does once the service has started.
  let runs = 0;
  function setUp({ stopStatus = 0 } = {}) {
    const home = join(dir, `brew-${++runs}`);
    const calls = join(home, "calls");
    mkdirSync(join(home, "tmp"), { recursive: true });
    writeFileSync(join(home, "brew"), `#!/bin/sh\necho "$2 begins" >> "${calls}"\nif [ "$2" = stop ]; then sleep 1; echo "stop ends" >> "${calls}"; exit ${stopStatus}; fi\necho "$2 ends" >> "${calls}"\n`, { mode: 0o755 });
    const run = (then) => {
      const script = `import { createOllama } from ${JSON.stringify(pathToFileURL(join(ROOT, "scripts", "ollama.mjs")).href)};
        const o = await createOllama({ url: "http://127.0.0.1:9", log() {} });
        process.on("exit", () => o.stopNow());
        await o.start();
        ${then}`;
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        stdio: "ignore",
        detached: true, // a process group of its own, like a job started from a terminal
        env: { ...process.env, LOAM_DATA_DIR: join(home, "data"), LOAM_OLLAMA: "brew", TMPDIR: join(home, "tmp"), PATH: `${home}${delimiter}${process.env.PATH}` },
      });
      children.push(child);
      return child;
    };
    const lines = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
    const left = () => readdirSync(join(home, "tmp")).filter((name) => name.startsWith("loam-watch-"));
    return { run, lines, left };
  }
  const STARTED = ["restart begins", "restart ends"];
  const STOPPED = ["stop begins", "stop ends"];
  const WAIT = "setInterval(() => {}, 1000);";

  it("a launcher that ends in an unforeseen way stops it once, not twice", LONG, async () => {
    const { run, lines, left } = setUp();
    await once(run("process.exit(1);"), "exit");
    await until(() => left().length === 0, "the watcher to end");
    assert.deepEqual(lines(), [...STARTED, ...STOPPED]);
  });

  it("a stop that fails is tried once more", LONG, async () => {
    const { run, lines, left } = setUp({ stopStatus: 1 });
    await once(run("await o.stop(); process.exit(0);"), "exit");
    await until(() => left().length === 0, "the watcher to end");
    assert.deepEqual(lines(), [...STARTED, ...STOPPED, ...STOPPED]);
  });

  it("Ctrl+C again while the service is stopping doesn't interrupt the stop", LONG, async () => {
    const { run, lines, left } = setUp();
    const child = run(`process.on("SIGINT", () => {}); await o.stop(); process.exit(0);`);
    await until(() => lines().includes("stop begins"), "the stop to begin");
    process.kill(-child.pid, "SIGINT"); // the terminal signals the whole foreground job
    await once(child, "exit");
    await until(() => left().length === 0, "the watcher to end");
    assert.deepEqual(lines(), [...STARTED, ...STOPPED], "stopped at the first try, with no need for the watcher");
  });

  it("a launcher started right after another was killed waits for that one's service to stop", LONG, async () => {
    const { run, lines } = setUp();
    const first = run(WAIT);
    await until(() => lines().length === 2, "the first to start");
    await sleep(200);
    first.kill("SIGKILL");
    await once(first, "exit");
    const second = run(WAIT);
    await until(() => lines().filter((l) => l === "restart ends").length === 2, "the second to start");
    assert.deepEqual(lines(), [...STARTED, ...STOPPED, ...STARTED], "stopped, and only then started again");
    second.kill("SIGKILL");
    await until(() => lines().length === 8, "the second's to stop");
  });

  it("only a watcher left alone is waited for, and not forever", async () => {
    const folder = mkdtempSync(join(dir, "watchers-"));
    const running = new Set([1, 2, 3]);
    const wait = async () => {
      const from = Date.now();
      await earlierWatchers({ dir: folder, timeout: 300, every: 10, isAlive: (pid) => running.has(pid) });
      return Date.now() - from;
    };
    writeFileSync(join(folder, "loam-watch-1-2"), ""); // its launcher runs
    writeFileSync(join(folder, "loam-watch-8-9"), ""); // left by a crash
    assert.ok((await wait()) < 200);
    assert.deepEqual(readdirSync(folder), ["loam-watch-1-2"]);
    writeFileSync(join(folder, "loam-watch-3-9"), ""); // left alone, and never ends
    const took = await wait();
    assert.ok(took >= 300 && took < 2000, `${took} ms`);
    await earlierWatchers({ dir: join(folder, "missing") });
  });
});

describe("an Ollama that was already running", { skip: process.platform === "win32" }, () => {
  it("has its models unloaded even if Ctrl+C is pressed again meanwhile", LONG, async () => {
    let asked = false;
    let unloads = 0;
    const server = http.createServer((req, res) => {
      if (req.url === "/api/generate") {
        unloads++;
        return res.end("{}");
      }
      if (req.url !== "/api/ps") return res.end("{}");
      asked = true;
      setTimeout(() => res.end(JSON.stringify({ models: [{ name: "a" }] })), 1000);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const script = `import { createOllama } from ${JSON.stringify(pathToFileURL(join(ROOT, "scripts", "ollama.mjs")).href)};
        process.on("SIGINT", () => {});
        const o = await createOllama({ url: "http://127.0.0.1:${server.address().port}", log() {} });
        await o.stop();
        process.exit(0);`;
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "ignore", detached: true, env: { ...process.env, LOAM_DATA_DIR: join(dir, "data"), LOAM_OLLAMA: "external" } });
      children.push(child);
      await until(() => asked, "the unloading to begin");
      process.kill(-child.pid, "SIGINT");
      await once(child, "exit");
      assert.equal(unloads, 1);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("waiting for the app", () => {
  const running = { exitCode: null, signalCode: null };
  it("gives up at the deadline, whatever the server does with the connection", async () => {
    const refused = () => Promise.reject(new Error("refused"));
    // The timer stands for the open connection: a signal's own timeout doesn't keep Node running (22 would end here).
    const silent = (url, { signal }) =>
      new Promise((resolve, reject) => {
        const connection = setInterval(() => {}, 1000);
        signal.addEventListener("abort", () => {
          clearInterval(connection);
          reject(signal.reason);
        });
      });
    for (const fetchFn of [refused, silent, async () => ({ ok: false })]) {
      const from = Date.now();
      assert.equal(await waitForApp("http://x", running, { timeout: 200, every: 10, fetchFn }), "timeout");
      assert.ok(Date.now() - from < 1500);
    }
  });
  it("tells a server that is up from one that has ended", async () => {
    assert.equal(await waitForApp("http://x", running, { fetchFn: async () => ({ ok: true }) }), "ready");
    assert.equal(await waitForApp("http://x", { exitCode: null, signalCode: "SIGSEGV" }), "exited");
  });
});

it("the scripts the command needs are all in the package's list", () => {
  const list = readFileSync(join(ROOT, "scripts", "pack.mjs"), "utf8");
  const seen = new Set(["cli.mjs"]);
  for (const file of seen) {
    for (const [, name] of readFileSync(join(ROOT, "scripts", file), "utf8").matchAll(/["']\.\/([\w-]+\.mjs)["']/g)) seen.add(name);
  }
  for (const file of seen) assert.ok(list.includes(`"${file}"`), `${file} is missing from SCRIPTS in scripts/pack.mjs`);
  assert.equal(spawnSync(process.execPath, ["--check", join(ROOT, "scripts", "launch.mjs")]).status, 0);
});
