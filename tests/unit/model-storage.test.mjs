// The folder of the models, when the user chooses one (scripts/model-storage.mjs), and how the launcher starts
// Ollama on it (scripts/ollama.mjs). Everything happens in temporary folders: no real disk, no real Ollama.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultDataDir } from "../../lib/data-dir.ts";
import { CHOICE_FILE, dataDir, folderState, listDisks, prepareFolder, readChoice, serveEnv, SUBFOLDER, writeChoice } from "../../scripts/model-storage.mjs";
import { chooseMode, storageSupport } from "../../scripts/ollama.mjs";

const OLLAMA_MJS = pathToFileURL(fileURLToPath(new URL("../../scripts/ollama.mjs", import.meta.url))).href;
let dir;
let count = 0;
before(() => (dir = mkdtempSync(join(tmpdir(), "loam-models-"))));
after(() => rmSync(dir, { recursive: true, force: true }));
const fresh = () => {
  const folder = join(dir, String(++count));
  mkdirSync(folder);
  return folder;
};
// A folder laid out like Ollama's.
function store(folder = fresh()) {
  mkdirSync(join(folder, "blobs"), { recursive: true });
  mkdirSync(join(folder, "manifests"));
  return folder;
}
// Pretends that everything under `disk` is on a disk of its own.
const onDisk = (disk) => (path) => (path === disk || path.startsWith(`${disk}/`) ? 2 : 1);

describe("the choice", () => {
  it("is looked for where the app keeps its data", () => {
    for (const [platform, env, home] of [["darwin", {}, "/Users/a"], ["linux", {}, "/home/a"], ["linux", { XDG_DATA_HOME: "/x" }, "/home/a"], ["linux", { XDG_DATA_HOME: "x" }, "/home/a"], ["win32", { APPDATA: "C:\\A" }, "C:\\a"], ["win32", {}, "C:\\a"]]) {
      assert.equal(dataDir(env, platform, home), defaultDataDir(platform, env, home));
    }
    assert.equal(dataDir({ LOAM_DATA_DIR: "/a", OLLAMA_WRAP_DATA_DIR: "/b" }), "/a");
    assert.equal(dataDir({ OLLAMA_WRAP_DATA_DIR: "/b" }), "/b");
  });

  it("is none until one is made, can be changed, and can be taken back", () => {
    const env = { LOAM_DATA_DIR: join(fresh(), "not-there-yet") };
    assert.equal(readChoice(env), null);
    writeChoice(null, env);
    assert.equal(existsSync(env.LOAM_DATA_DIR), false, "nothing is written for a choice that isn't there");
    writeChoice({ folder: "/Volumes/A/models", external: true }, env);
    assert.deepEqual(readChoice(env), { folder: "/Volumes/A/models", external: true });
    assert.deepEqual(readdirSync(env.LOAM_DATA_DIR), [CHOICE_FILE]);
    writeChoice(null, env);
    assert.equal(readChoice(env), null);
  });

  it("that can't be read is an error, not the models of this computer", () => {
    const env = { LOAM_DATA_DIR: fresh() };
    for (const text of ["", "{", "null", "{}", '{"folder":"relative"}', '{"folder":3}']) {
      writeFileSync(join(env.LOAM_DATA_DIR, CHOICE_FILE), text);
      assert.throws(() => readChoice(env), /damaged/, text);
    }
  });
});

describe("the state of the folder", () => {
  it("there, gone, or not allowed", { skip: process.getuid?.() === 0 }, () => {
    const folder = store();
    assert.equal(folderState({ folder, external: false }), "ok");
    assert.equal(folderState({ folder: join(folder, "gone"), external: false }), "missing");
    assert.equal(existsSync(join(folder, "gone")), false, "it is never made again");
    chmodSync(folder, 0o500);
    assert.equal(folderState({ folder, external: false }), "denied");
    chmodSync(folder, 0o700);
  });

  it("a folder left behind by a disk that was pulled out isn't the disk", () => {
    const folder = store();
    assert.equal(folderState({ folder, external: true }, { home: dir }), "missing");
    assert.equal(folderState({ folder, external: true }, { home: dir, device: onDisk(folder) }), "ok");
  });
});

describe("choosing a folder", () => {
  const prepare = (path, disk) => prepareFolder(path, { home: dir, device: disk ? onDisk(disk) : () => 1 });

  it("an empty folder or one of Ollama's is used as it is", () => {
    const empty = fresh();
    writeFileSync(join(empty, ".DS_Store"), "");
    assert.deepEqual(prepare(empty), { folder: empty, external: false });
    const models = store();
    assert.deepEqual(prepare(models), { folder: models, external: false });
  });

  it("on a disk, or next to other files, a folder is made for the models", () => {
    const disk = fresh();
    assert.deepEqual(prepare(disk, disk), { folder: join(disk, SUBFOLDER), external: true });
    assert.deepEqual(prepare(disk, disk), { folder: join(disk, SUBFOLDER), external: true }, "and found again");
    const full = fresh();
    writeFileSync(join(full, "photo.jpg"), "mine");
    assert.equal(prepare(full).folder, join(full, SUBFOLDER));
    assert.equal(readFileSync(join(full, "photo.jpg"), "utf8"), "mine");
  });

  it("models carried here from another computer are found on their disk", () => {
    const disk = fresh();
    store(join(disk, SUBFOLDER));
    assert.equal(prepare(disk, disk).folder, join(disk, SUBFOLDER));
  });

  it("what an interrupted copy leaves is refused", () => {
    const folder = fresh();
    mkdirSync(join(folder, "blobs"));
    assert.throws(() => prepare(folder), /incomplete/);
  });

  it("says what is wrong with a path", () => {
    const file = join(fresh(), "file");
    writeFileSync(file, "");
    assert.throws(() => prepare("models"), /full path/);
    assert.throws(() => prepare(undefined), /full path/);
    assert.throws(() => prepare(file), /a file, not a folder/);
    assert.throws(() => prepare(join(dir, "nowhere")), /doesn't exist/);
  });

  it("lists the disks, not the folders and links next to them", () => {
    const root = fresh();
    for (const name of ["Disk", "folder", ".hidden"]) mkdirSync(join(root, name));
    symlinkSync("/", join(root, "System"));
    assert.deepEqual(listDisks({ roots: [root, join(root, "none")], home: dir, device: onDisk(join(root, "Disk")) }), [{ name: "Disk", path: join(root, "Disk") }]);
  });
});

describe("starting Ollama", () => {
  const base = { disabled: false, forced: undefined, url: "http://localhost:11434", brew: false, up: false, bin: "/bin/ollama" };

  it("with a folder, Homebrew's service makes way; everything else stays as it was", () => {
    assert.equal(chooseMode({ ...base, brew: true, folder: true }), "serve");
    assert.equal(chooseMode({ ...base, brew: true, up: true, folder: true }), "serve");
    assert.equal(chooseMode({ ...base, brew: true }), "brew");
    for (const machine of [{}, { up: true }, { bin: null }, { disabled: true }, { forced: "brew", brew: true }, { forced: "external" }, { brew: true, bin: null }, { url: "http://10.0.0.2:11434" }]) {
      assert.equal(chooseMode({ ...base, ...machine, folder: true }), chooseMode({ ...base, ...machine }), JSON.stringify(machine));
    }
  });

  it("knows when a folder can be chosen", () => {
    assert.equal(storageSupport({ mode: "serve", bin: "/bin/ollama" }), "live");
    assert.equal(storageSupport({ mode: "brew", bin: "/bin/ollama" }), "restart");
    assert.equal(storageSupport({ mode: "brew", forced: "brew", bin: "/bin/ollama" }), "no");
    assert.equal(storageSupport({ mode: "external", bin: null }), "no");
  });

  it("nothing is added to Ollama's settings without a folder", () => {
    assert.deepEqual(serveEnv(null, { env: {} }), {});
    // Back to this computer's models while still in place of Homebrew's service: as that would run them.
    assert.deepEqual(serveEnv(null, { homebrew: true, env: {} }), { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" });
    assert.deepEqual(serveEnv({ folder: "/m" }, { env: {} }), { OLLAMA_MODELS: "/m", OLLAMA_NOPRUNE: "1" });
    assert.deepEqual(serveEnv({ folder: "/m" }, { homebrew: true, env: { OLLAMA_KV_CACHE_TYPE: "f16" } }), {
      OLLAMA_MODELS: "/m",
      OLLAMA_NOPRUNE: "1",
      OLLAMA_FLASH_ATTENTION: "1",
      OLLAMA_KV_CACHE_TYPE: "f16",
    });
  });
});

// The launcher's part for real, with stand-ins for `ollama` (writes its settings down and waits) and `brew`.
describe("the launcher", { skip: process.platform === "win32" }, () => {
  function setUp({ choice, brew = false, port = 11434 } = {}) {
    const home = fresh();
    const at = (name) => join(home, name);
    mkdirSync(at("tmp"));
    if (choice) writeChoice(choice, { LOAM_DATA_DIR: at("data") });
    writeFileSync(at("ollama"), `#!/bin/sh\nenv > "${at("env.part")}"; echo "PID=$$" >> "${at("env.part")}"; mv "${at("env.part")}" "${at("env")}"\nexec sleep 60\n`, { mode: 0o755 });
    writeFileSync(at("brew"), `#!/bin/sh\necho "$2" >> "${at("calls")}"\nrm -f "${at("service")}"\n`, { mode: 0o755 });
    if (brew) mkdirSync(at("opt/ollama"), { recursive: true });
    const settings = () => (existsSync(at("env")) ? Object.fromEntries(readFileSync(at("env"), "utf8").split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) : null);
    const run = () => {
      // `isUp`: something answers while the file "service" is there.
      const script = `import { existsSync } from "node:fs";
        import { createOllama } from ${JSON.stringify(OLLAMA_MJS)};
        const o = await createOllama({ url: "http://127.0.0.1:${port}", log: (m) => console.log(m), isUp: async () => existsSync(${JSON.stringify(at("service"))}) });
        process.on("SIGTERM", async () => { await o.stop(); process.exit(0); });
        await o.start();
        console.log("ENV " + JSON.stringify(o.env()));
        setInterval(() => {}, 1000);`;
      const env = { ...process.env, LOAM_DATA_DIR: at("data"), LOAM_OLLAMA: "", LOAM_OLLAMA_BIN: at("ollama"), TMPDIR: at("tmp"), HOMEBREW_PREFIX: home, PATH: `${home}${delimiter}${process.env.PATH}` };
      for (const name of ["OLLAMA_MODELS", "OLLAMA_NOPRUNE", "OLLAMA_FLASH_ATTENTION", "OLLAMA_KV_CACHE_TYPE"]) delete env[name];
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env });
      child.output = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (child.output += d));
      return child;
    };
    return { at, run, settings, calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []) };
  }
  async function until(check, child) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`waited too long\n${child.output}`);
  }
  const alive = (pid) => {
    try {
      process.kill(Number(pid), 0);
      return true;
    } catch {
      return false;
    }
  };
  const envOf = (child) => JSON.parse(/ENV (.*)/.exec(child.output)[1]);
  async function end(child, signal = "SIGTERM") {
    child.kill(signal);
    if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
  }

  it("starts Ollama on the folder, and stops it even if killed outright", async () => {
    for (const signal of ["SIGTERM", "SIGKILL"]) {
      const { run, settings } = setUp({ choice: { folder: store(), external: false } }); // anew: the first one's pid is gone
      const child = run();
      try {
        await until(() => settings() && child.output.includes("ENV "), child);
        const { OLLAMA_MODELS, OLLAMA_NOPRUNE, PID } = settings();
        assert.match(OLLAMA_MODELS, /loam-models-/);
        assert.equal(OLLAMA_NOPRUNE, "1");
        assert.equal(envOf(child).LOAM_OLLAMA_STORAGE, "live");
        assert.equal(alive(PID), true, "Ollama runs");
        await end(child, signal);
        await until(() => !alive(PID), child);
      } finally {
        await end(child, "SIGKILL");
      }
    }
  });

  it("replaces Homebrew's service, and keeps the settings it has", { skip: process.platform !== "darwin" && "Homebrew's formula is a Mac thing" }, async () => {
    const { at, run, settings, calls } = setUp({ choice: { folder: store(), external: false }, brew: true });
    writeFileSync(at("service"), "");
    const child = run();
    try {
      await until(() => settings(), child);
      assert.deepEqual(calls(), ["stop"]);
      assert.equal(settings().OLLAMA_KV_CACHE_TYPE, "q8_0");
    } finally {
      await end(child, "SIGKILL");
    }
  });

  it("leaves alone an Ollama that was already running, and says the folder isn't used", async () => {
    const { at, run, settings, calls } = setUp({ choice: { folder: store(), external: false }, port: 11499 }); // not Homebrew's address
    writeFileSync(at("service"), "");
    const child = run();
    try {
      await until(() => child.output.includes("ENV "), child);
      assert.match(child.output, /folder you chose for the models isn't used/);
      assert.equal(envOf(child).LOAM_OLLAMA_STORAGE, "no");
      assert.equal(settings(), null);
      assert.deepEqual(calls(), []);
      assert.equal(existsSync(at("service")), true);
    } finally {
      await end(child, "SIGKILL");
    }
  });

  it("with the disk missing it starts nothing, says so, and starts once the disk is back", async () => {
    const disk = join(fresh(), "disk");
    const { run, settings } = setUp({ choice: { folder: disk, external: false } });
    const child = run();
    try {
      await until(() => child.output.includes("ENV "), child);
      assert.match(child.output, /isn't there\. Connect the disk/);
      assert.equal(existsSync(disk), false);
      const { LOAM_OLLAMA_CONTROL } = envOf(child);
      const ask = async () => {
        const net = await import("node:net");
        const socket = net.connect(LOAM_OLLAMA_CONTROL);
        socket.write('{"action":"start"}\n');
        let text = "";
        for await (const chunk of socket) text += chunk;
        return JSON.parse(text);
      };
      const refused = await ask();
      assert.equal(refused.ok, false);
      assert.match(refused.error, /isn't there/);
      assert.equal(settings(), null);
      store(disk);
      assert.deepEqual(await ask(), { ok: true });
      await until(() => settings(), child);
      assert.equal(settings().OLLAMA_MODELS, disk);
    } finally {
      await end(child, "SIGKILL");
    }
  });

  it("with no folder chosen Ollama is started with nothing added", async () => {
    const { at, run, settings } = setUp({ port: 11499 }); // not Homebrew's address: this computer may have it
    const child = run();
    try {
      await until(() => settings(), child);
      for (const name of ["OLLAMA_MODELS", "OLLAMA_NOPRUNE", "OLLAMA_FLASH_ATTENTION", "OLLAMA_KV_CACHE_TYPE"]) assert.equal(settings()[name], undefined, name);
      assert.equal(existsSync(at("data")), false, "and nothing is written");
    } finally {
      await end(child, "SIGKILL");
    }
  });

  it("the file of the choice is for this user only", () => {
    const env = { LOAM_DATA_DIR: fresh() };
    writeChoice({ folder: "/m", external: false }, env);
    assert.equal(statSync(join(env.LOAM_DATA_DIR, CHOICE_FILE)).mode & 0o777, 0o600);
  });
});
