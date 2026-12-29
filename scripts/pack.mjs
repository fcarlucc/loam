// Makes the npm package: the app already built, with the `loam` command (`npm run pack`).
//
//   dist/npm/                 the package's folder, as it will be installed
//   dist/loam-ai-<version>.tgz   the same, as `npm publish` would send it
//
// The package's root is Next's standalone build (server.js, the build folder, and a node_modules holding only
// the files the server needs), next to bin/ and scripts/ for the command. npm leaves a package's node_modules
// out unless its packages are declared as bundled, so they are: nothing is then fetched when it is installed.
// Nothing is published from here.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXCEPTIONS, thirdPartyLicenses } from "./licenses.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BUILD = ".next-pack"; // its own build folder, so a running `npm run dev` is left alone
const DIST = join(ROOT, "dist");
const OUT = join(DIST, "npm");
const NAME = "loam-ai";
// What the command needs of scripts/: the launcher, not the tools of the repository.
const SCRIPTS = ["cli.mjs", "launch.mjs", "model-storage.mjs", "ollama.mjs", "ollama-keeper.mjs", "ollama-unload.mjs", "ollama-watch.mjs", "parent-watch.mjs", "ports.mjs"];
// Traced into the build though the app never loads it: the image libraries, compiled for one system.
const LEFT_OUT = /^(sharp|@img|@next\/safe-image-optimization.*)$/;

const app = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const say = (msg) => console.log(`[pack] ${msg}`);
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
  if (result.status !== 0) {
    console.error(`[pack] ${command} ${args.join(" ")} failed`);
    process.exit(result.status ?? 1);
  }
  return result;
}

say("building the app");
// Building opens no database; should that ever change, it must not be the user's.
const scratch = mkdtempSync(join(tmpdir(), "loam-pack-"));
rmSync(join(ROOT, BUILD), { recursive: true, force: true });
run(process.execPath, [createRequire(import.meta.url).resolve("next/dist/bin/next"), "build"], {
  env: { ...process.env, LOAM_STANDALONE: "1", OLLAMA_WRAP_DIST_DIR: BUILD, NEXT_TELEMETRY_DISABLED: "1", LOAM_DATA_DIR: scratch },
});
rmSync(scratch, { recursive: true, force: true });

say("putting the package together");
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
// Code that reads a file Next can't tell apart from the project's makes it carry the whole folder, a database in data/
// included: the build's warnings say which line does.
const strays = readdirSync(join(ROOT, BUILD, "standalone")).filter((name) => ![BUILD, "node_modules", "package.json", "server.js"].includes(name));
if (strays.length) {
  console.error(`[pack] The build carries files of the project that the server doesn't need: ${strays.join(", ")}`);
  process.exit(1);
}
cpSync(join(ROOT, BUILD, "standalone"), OUT, { recursive: true });
// The pages' scripts and styles, and the files served as they are: the server expects them next to it.
cpSync(join(ROOT, BUILD, "static"), join(OUT, BUILD, "static"), { recursive: true });
if (existsSync(join(ROOT, "public"))) cpSync(join(ROOT, "public"), join(OUT, "public"), { recursive: true });
for (const entry of readdirSync(join(OUT, "node_modules"))) {
  const names = entry.startsWith("@") ? [entry, ...readdirSync(join(OUT, "node_modules", entry)).map((sub) => `${entry}/${sub}`)] : [entry];
  for (const name of names) if (LEFT_OUT.test(name)) rmSync(join(OUT, "node_modules", name), { recursive: true, force: true });
}
// Only of use to whoever builds the app: source maps, and the lists of files each page was traced to.
for (const file of readdirSync(OUT, { recursive: true })) if (/\.map$|\.nft\.json$/.test(file)) rmSync(join(OUT, file));
// Next writes the folder it was built in into the server's settings, where nothing needs it at run time: it
// would tell everyone the name of the user who made the package.
for (const file of ["server.js", join(BUILD, "required-server-files.json")]) {
  const path = join(OUT, file);
  const here = JSON.stringify(ROOT.replace(/[/\\]$/, "")).slice(1, -1); // as it is spelled inside JSON
  writeFileSync(path, readFileSync(path, "utf8").replaceAll(here, "/loam"));
}
mkdirSync(join(OUT, "scripts"));
for (const file of SCRIPTS) cpSync(join(ROOT, "scripts", file), join(OUT, "scripts", file));
cpSync(join(ROOT, "bin"), join(OUT, "bin"), { recursive: true });
for (const file of ["README.md", "LICENSE", "SECURITY.md"]) if (existsSync(join(ROOT, file))) cpSync(join(ROOT, file), join(OUT, file));

// The packages the build carries, by name ("next", "@swc/helpers", ...).
const modules = join(OUT, "node_modules");
const bundled = readdirSync(modules).flatMap((entry) =>
  entry.startsWith("@") ? readdirSync(join(modules, entry)).map((sub) => `${entry}/${sub}`) : statSync(join(modules, entry)).isDirectory() ? [entry] : [],
);
// Each keeps its manifest, cut down to what is really there: a dependency that the build left out (a compiler,
// a library compiled per system) must not be fetched at install time, and nothing may run a script.
const versions = {};
for (const name of bundled) {
  const file = join(modules, name, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  versions[name] = manifest.version;
  const dependencies = Object.fromEntries(Object.entries(manifest.dependencies ?? {}).filter(([dep]) => bundled.includes(dep)));
  for (const key of ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "devDependencies", "scripts", "bundleDependencies", "bundledDependencies"]) {
    delete manifest[key];
  }
  if (Object.keys(dependencies).length) manifest.dependencies = dependencies;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

// The licenses ask for their text to travel with the code.
const licenses = thirdPartyLicenses({ out: OUT });
if (licenses.problems.length) {
  console.error(`[pack] The package can't be distributed as it is (see scripts/licenses.mjs):\n${licenses.problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
writeFileSync(join(OUT, "THIRD_PARTY_LICENSES.md"), licenses.markdown);
const special = licenses.entries.filter((e) => e.name in EXCEPTIONS).map((e) => `${e.label} (${e.license})`);
say(`licenses of ${licenses.entries.length} packages in THIRD_PARTY_LICENSES.md; accepted by name: ${special.join(", ") || "none"}`);

writeFileSync(
  join(OUT, "package.json"),
  `${JSON.stringify(
    {
      name: NAME,
      version: app.version,
      description: "A private workspace for local AI. Chat, compare and benchmark models with Ollama, LM Studio, llama.cpp and MLX. No cloud, no account, no Docker.",
      keywords: ["local-ai", "llm", "ollama", "lm-studio", "llama-cpp", "mlx", "chat", "benchmark", "local-first", "privacy", "offline"],
      license: "MIT",
      homepage: "https://github.com/fcarlucc/loam#readme",
      repository: { type: "git", url: "git+https://github.com/fcarlucc/loam.git" },
      bugs: { url: "https://github.com/fcarlucc/loam/issues" },
      bin: { loam: "bin/loam.cjs", [NAME]: "bin/loam.cjs" },
      engines: app.engines,
      os: ["darwin", "linux"], // elsewhere npm says so, instead of installing what was never tried there
      files: ["bin", "scripts", "server.js", BUILD, "public", "SECURITY.md", "THIRD_PARTY_LICENSES.md"],
      dependencies: versions,
      bundleDependencies: bundled,
    },
    null,
    2,
  )}\n`,
);

say("packing");
const packed = spawnSync("npm", ["pack", "--pack-destination", DIST, "--json"], { cwd: OUT, encoding: "utf8", shell: process.platform === "win32" });
if (packed.status !== 0) {
  console.error(packed.stderr);
  process.exit(packed.status ?? 1);
}
const [info] = JSON.parse(packed.stdout);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
say(`dist/${info.filename}: ${mb(info.size)} to download, ${mb(info.unpackedSize)} installed, ${info.entryCount} files, ${bundled.length} packages carried`);
say(`try it:  npm install --prefix /tmp/loam-try "$PWD/dist/${info.filename}" && LOAM_DATA_DIR=/tmp/loam-try/data /tmp/loam-try/node_modules/.bin/loam`);
