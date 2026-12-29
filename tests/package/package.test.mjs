// The npm package, as someone would get it: installed from the tarball `npm run pack` made, into an empty
// folder, with the network refused. Nothing here publishes anything, and the app keeps its chats in a
// throwaway folder (LOAM_DATA_DIR), never in the system's.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { once } from "node:events";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { canConnect, exited, freePort, ROOT, waitFor } from "../e2e/helpers/app.mjs";
import { startFakeOllama } from "../e2e/helpers/fake-ollama.mjs";
import { apiClient, chat, rawRequest } from "../e2e/helpers/http.mjs";

const LONG = { timeout: 120_000 };
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
const TARBALL = join(ROOT, "dist", `loam-ai-${VERSION}.tgz`);

let prefix; // where the package is installed
let bin; // its command
let ollama;
const started = [];

// Runs the command to its end: { status, stdout, stderr }.
const loam = (args, options = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 30_000, ...options });

// Starts the app from the package, in a folder of its own, like someone who typed `loam` anywhere.
async function start({ command = bin, args = [], env = {} } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "loam-cwd-"));
  const dataDir = mkdtempSync(join(tmpdir(), "loam-data-"));
  const port = await freePort();
  const child = spawn(process.execPath, [command, "--no-ollama", "-p", String(port), ...args], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, OLLAMA_HOST_URL: ollama.url, LOAM_DATA_DIR: dataDir, NO_COLOR: "1", FORCE_COLOR: "0", ...env },
  });
  const app = { child, cwd, dataDir, port, url: `http://127.0.0.1:${port}`, output: "" };
  child.stdout.on("data", (d) => (app.output += d));
  child.stderr.on("data", (d) => (app.output += d));
  started.push(app);
  await waitFor(async () => (await fetch(`${app.url}/api/system`)).ok, { timeout: 30_000, what: `the packaged app on port ${port}\n${app.output}` });
  return app;
}

before(async () => {
  assert.ok(existsSync(TARBALL), `no package at ${TARBALL}: run \`npm run pack\` first`);
  prefix = mkdtempSync(join(tmpdir(), "loam-install-"));
  // --offline: whatever isn't inside the tarball makes the install fail, instead of being fetched.
  const install = spawnSync("npm", ["install", "--offline", "--no-audit", "--no-fund", "--prefix", prefix, TARBALL], {
    encoding: "utf8",
    cwd: prefix,
    shell: process.platform === "win32",
  });
  assert.equal(install.status, 0, `npm install failed:\n${install.stdout}\n${install.stderr}`);
  bin = join(prefix, "node_modules", "loam-ai", "bin", "loam.cjs");
  ollama = await startFakeOllama();
});

after(async () => {
  for (const app of started) {
    if (app.child.exitCode === null && app.child.signalCode === null) {
      // Asked first: killed outright, the command couldn't end its server, which would outlive the tests.
      app.child.kill("SIGINT");
      if (!(await exited(app.child, 10_000))) app.child.kill("SIGKILL");
    }
    rmSync(app.cwd, { recursive: true, force: true });
    rmSync(app.dataDir, { recursive: true, force: true });
  }
  await ollama?.close();
  if (prefix) rmSync(prefix, { recursive: true, force: true });
});

describe("the npm package", () => {
  it("installs with the network refused, and brings nothing else to install", () => {
    const installed = readdirSync(join(prefix, "node_modules")).filter((name) => !name.startsWith("."));
    assert.deepEqual(installed, ["loam-ai"]);
    assert.ok(existsSync(join(prefix, "node_modules", ".bin", "loam")), "the loam command");
    assert.ok(existsSync(join(prefix, "node_modules", ".bin", "loam-ai")), "the command npx runs");
    const carried = readdirSync(join(prefix, "node_modules", "loam-ai", "node_modules"));
    assert.ok(carried.includes("next") && carried.includes("react"), "the build's own modules come with it");
    assert.ok(!carried.includes("sharp") && !carried.includes("@img"), "no library compiled for one system");
    const fromNext = join(prefix, "node_modules", "loam-ai", "node_modules", "@next");
    assert.ok(!existsSync(fromNext) || !readdirSync(fromNext).some((name) => name.startsWith("safe-image-optimization")), "nor the one Next brings");
    // No package it carries may run a script or ask for more at install time.
    for (const name of ["next", "react", "react-dom"]) {
      const manifest = JSON.parse(readFileSync(join(prefix, "node_modules", "loam-ai", "node_modules", name, "package.json"), "utf8"));
      for (const key of ["scripts", "optionalDependencies", "peerDependencies", "devDependencies"]) assert.equal(manifest[key], undefined, `${name}: ${key}`);
    }
  });

  it("doesn't tell where, or by whom, it was built, and carries no database or settings file", () => {
    const root = join(prefix, "node_modules", "loam-ai");
    const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    assert.ok(files.length > 1000);
    const here = ROOT.replace(/[/\\]$/, "");
    for (const f of files) {
      assert.ok(!/^\.env|\.(db|db-wal|db-shm|sqlite)$/.test(f.name), `${f.name} is in the package`);
      assert.ok(!/\.(map|nft\.json|tsbuildinfo|log)$/.test(f.name), `${f.name}, of use only to who builds the app, is in the package`);
      const path = join(f.parentPath, f.name);
      assert.ok(!readFileSync(path).includes(here), `${path} names the folder it was built in`);
    }
  });

  it("carries the licenses of everything it is made of", () => {
    const text = readFileSync(join(prefix, "node_modules", "loam-ai", "THIRD_PARTY_LICENSES.md"), "utf8");
    // Carried as they are, built into the pages, inside Next, and the fonts.
    const carried = JSON.parse(readFileSync(join(prefix, "node_modules", "loam-ai", "package.json"), "utf8")).bundleDependencies;
    for (const name of [...carried, "react-markdown", "highlight.js", "katex", "mermaid", "d3-shape", "tailwindcss", "ws", "langium", "undici", "Geist and Geist Mono"]) {
      assert.ok(text.includes(`\n- ${name} `), `${name} isn't named`);
    }
    assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/);
    assert.match(text, /- elkjs [\d.]+: EPL-2\.0/);
    assert.match(text, /https:\/\/github\.com\/kieler\/elkjs/, "where the source of what is under the EPL can be had");
    const epl = readFileSync(join(ROOT, "node_modules", "elkjs", "LICENSE.md"), "utf8").trim();
    assert.ok(epl.includes("Eclipse Public License - v 2.0") && text.includes(epl), "the whole text of the EPL");
    assert.doesNotMatch(text.slice(0, text.indexOf("\n## ")), /GPL/, "nothing under the GPL or the LGPL");
  });

  it("stays small", () => {
    const packed = JSON.parse(spawnSync("npm", ["pack", "--dry-run", "--json", TARBALL], { encoding: "utf8", cwd: prefix, shell: process.platform === "win32" }).stdout)[0];
    assert.ok(packed.size < 15 * 1024 * 1024, `the download is ${(packed.size / 1024 / 1024).toFixed(1)} MB: something large got in`);
  });

  it("says its version and its options, and refuses what it doesn't know", () => {
    assert.equal(loam(["--version"]).stdout.trim(), VERSION);
    const help = loam(["--help"]);
    assert.equal(help.status, 0);
    for (const option of ["--port", "--no-open", "--no-ollama", "--check-update"]) assert.match(help.stdout, new RegExp(option));
    const wrong = loam(["--bogus"]);
    assert.equal(wrong.status, 2);
    assert.match(wrong.stderr, /Unknown option: --bogus/);
    assert.equal(loam(["--port", "abc"]).status, 2);
  });

  it("a Node too old for it is told what to install", () => {
    // 22.15 and 23.11 have node:sqlite, but not the full-text search the database needs.
    for (const version of ["18.0.0", "20.11.1", "22.15.0", "23.11.0"]) {
      const script = `Object.defineProperty(process.versions, "node", { value: "${version}" }); require(${JSON.stringify(bin)});`;
      const old = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
      assert.equal(old.status, 1);
      assert.match(old.stderr, new RegExp(`Loam needs Node\\.js 24 or later, or 22 from 22\\.16 on, and this is ${version.replaceAll(".", "\\.")}`));
    }
  });

  it("starts from any folder, on this computer only, and keeps the chats in the data folder", LONG, async () => {
    const app = await start();
    assert.match(app.output, new RegExp(`Loam ${VERSION.replaceAll(".", "\\.")}`));
    // Said a moment after the app answers: the command asks it, too, before it announces the address.
    await waitFor(() => app.output.includes(`Open http://127.0.0.1:${app.port}`), { timeout: 10_000, what: `the address to be announced\n${app.output}` });

    // The page, with its security policy, and the scripts it names.
    const page = await fetch(app.url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    const html = await page.text();
    assert.match(html, /<title>Loam<\/title>/);
    const asset = /\/_next\/static\/[^"']+\.js/.exec(html)?.[0];
    assert.ok(asset, "the page names its scripts");
    assert.equal((await fetch(app.url + asset)).status, 200);
    const icon = /href="(\/(?:icon|favicon)[^"]*)"/.exec(html)?.[1];
    assert.ok(icon, "the page names its icon");
    assert.equal((await fetch(app.url + icon.replaceAll("&amp;", "&"))).status, 200);

    // A whole conversation: the model answers, and the chat is saved where it should be.
    const api = apiClient(app.url);
    const reply = await chat(api, { model: "fake:latest", content: "Hello from the package" });
    assert.equal(reply.status, 200);
    assert.match(reply.text, /Hello from the package/);
    assert.equal((await api.json("/api/chats")).data.chats.length, 1);
    assert.ok(existsSync(join(app.dataDir, "loam.db")), "the database is in the data folder");
    assert.deepEqual(readdirSync(app.cwd), [], "nothing is written where the command was typed");

    // A request that says it is for another host is refused, as from a clone.
    const guarded = await rawRequest({ port: app.port, path: "/api/chats", headers: { Host: "evil.example" } });
    assert.equal(guarded.status, 403);

    // Not reachable from the network: nothing listens on this machine's other addresses.
    const others = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a && !a.internal && a.family === "IPv4")
      .map((a) => a.address);
    for (const address of others) assert.equal(await canConnect(address, app.port, 500), false, `listening on ${address}`);

    // Ctrl+C: it ends, and lets go of the port.
    app.child.kill("SIGINT");
    assert.ok(await exited(app.child, 15_000), `still running after Ctrl+C\n${app.output}`);
    await waitFor(async () => !(await canConnect("127.0.0.1", app.port)), { timeout: 10_000, what: "the port to be released" });
  });

  it("finds its chats again when it is started another time", LONG, async () => {
    const first = await start();
    const api = apiClient(first.url);
    await chat(api, { model: "fake:latest", content: "Kept across versions" });
    first.child.kill("SIGINT");
    assert.ok(await exited(first.child, 15_000));
    // The same data folder, another working folder: the chat is still there.
    const second = await start({ env: { LOAM_DATA_DIR: first.dataDir } });
    const chats = (await apiClient(second.url).json("/api/chats")).data.chats;
    assert.equal(chats.length, 1);
    second.child.kill("SIGINT");
    assert.ok(await exited(second.child, 15_000));
  });

  it("an update installed over it finds the chats, and uninstalling leaves them", LONG, async () => {
    const mine = mkdtempSync(join(tmpdir(), "loam update è "));
    const dataDir = mkdtempSync(join(tmpdir(), "loam-data-"));
    const npm = (...args) => {
      const result = spawnSync("npm", [...args, "--offline", "--no-audit", "--no-fund", "--prefix", mine], { encoding: "utf8", cwd: mine });
      assert.equal(result.status, 0, `npm ${args[0]} failed:\n${result.stdout}\n${result.stderr}`);
      return result.stdout;
    };
    try {
      // The next version: the same package under another number.
      const next = join(mine, "next");
      cpSync(join(prefix, "node_modules", "loam-ai"), next, { recursive: true });
      const manifest = JSON.parse(readFileSync(join(next, "package.json"), "utf8"));
      writeFileSync(join(next, "package.json"), JSON.stringify({ ...manifest, version: "99.0.0" }));
      const packed = spawnSync("npm", ["pack", "--pack-destination", mine], { encoding: "utf8", cwd: next });
      assert.equal(packed.status, 0, packed.stderr);

      npm("install", TARBALL);
      const command = join(mine, "node_modules", ".bin", "loam"); // npm's link, as it is typed
      const first = await start({ command, env: { LOAM_DATA_DIR: dataDir } });
      await chat(apiClient(first.url), { model: "fake:latest", content: "Written by the old version" });
      first.child.kill("SIGINT");
      assert.ok(await exited(first.child, 15_000));

      npm("install", join(mine, "loam-ai-99.0.0.tgz"));
      const second = await start({ command, env: { LOAM_DATA_DIR: dataDir } });
      assert.match(second.output, /Loam 99\.0\.0/);
      const { chats } = (await apiClient(second.url).json("/api/chats")).data;
      assert.equal(chats.length, 1);
      assert.match(JSON.stringify((await apiClient(second.url).json(`/api/chats/${chats[0].id}`)).data), /Written by the old version/);
      second.child.kill("SIGINT");
      assert.ok(await exited(second.child, 15_000));

      npm("uninstall", "loam-ai");
      assert.ok(!existsSync(command));
      const db = new DatabaseSync(join(dataDir, "loam.db"));
      assert.equal(db.prepare("SELECT count(*) AS n FROM messages").get().n, 2);
      db.close();
    } finally {
      rmSync(mine, { recursive: true, force: true });
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("a database written by a newer Loam is left as it is, and the page and the terminal are told why", LONG, async () => {
    const first = await start();
    await chat(apiClient(first.url), { model: "fake:latest", content: "From the future" });
    first.child.kill("SIGINT");
    assert.ok(await exited(first.child, 15_000));
    const file = join(first.dataDir, "loam.db");
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 999; PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    const before = readFileSync(file);

    const second = await start({ env: { LOAM_DATA_DIR: first.dataDir } });
    const answer = await apiClient(second.url).json("/api/chats");
    assert.equal(answer.status, 500);
    assert.match(answer.data.error, /written by a newer version of Loam .* Update Loam to open it/);
    await waitFor(() => /written by a newer version of Loam/.test(second.output), { timeout: 5000, what: "the terminal to say so" });
    second.child.kill("SIGINT");
    assert.ok(await exited(second.child, 15_000));
    assert.ok(readFileSync(file).equals(before), "the database is untouched");
  });

  describe("--check-update", () => {
    let registry;
    let asked = [];
    let answer = () => ({ status: 200, body: { version: "9.9.9" } });
    before(async () => {
      registry = http.createServer((req, res) => {
        asked.push(req.url);
        const { status, body } = answer();
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      });
      registry.listen(0, "127.0.0.1");
      await once(registry, "listening");
    });
    after(() => registry.close());
    // Not spawnSync: the registry answers from this same process, which must stay free to do so.
    const check = async () => {
      const child = spawn(process.execPath, [bin, "--check-update"], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, npm_config_registry: `http://127.0.0.1:${registry.address().port}/` },
      });
      let stdout = "";
      child.stdout.on("data", (d) => (stdout += d));
      const [status] = await once(child, "exit");
      return { status, stdout };
    };

    it("asks the registry for the latest version, and says how to update", async () => {
      const result = await check();
      assert.equal(result.status, 0);
      assert.match(result.stdout, new RegExp(`Loam 9\\.9\\.9 is available \\(this is ${VERSION.replaceAll(".", "\\.")}\\)\\. To update: npx loam-ai@latest`));
      assert.deepEqual(asked, ["/loam-ai/latest"]);
    });

    it("says so when this is the latest, or when the registry can't tell", async () => {
      answer = () => ({ status: 200, body: { version: VERSION } });
      assert.match((await check()).stdout, /is the latest version/);
      answer = () => ({ status: 404, body: { error: "Not found" } });
      const missing = await check();
      assert.equal(missing.status, 1);
      assert.match(missing.stdout, /isn't on the registry/);
    });

    it("is the only time the registry is asked: starting the app asks nothing", LONG, async () => {
      asked = [];
      const app = await start({ env: { npm_config_registry: `http://127.0.0.1:${registry.address().port}/` } });
      await fetch(app.url);
      app.child.kill("SIGINT");
      assert.ok(await exited(app.child, 15_000));
      assert.deepEqual(asked, []);
    });
  });
});
