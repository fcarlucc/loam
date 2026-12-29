// The licenses of everything the npm package distributes, gathered into THIRD_PARTY_LICENSES.md by
// scripts/pack.mjs. Packing fails if one is missing or isn't on the list below.
//
// Most of that code is no longer in a node_modules folder: it was built into the pages' scripts, which keep no
// trace of where each piece came from. So the list is not read off the build, but made of
//   - every package the app needs to run, from package-lock.json (some never reach the build: naming one too
//     many does no harm, leaving one out would);
//   - every package carried in the package's own node_modules;
//   - what those packages carry copied into their own files (Mermaid's parser, for one, brings Langium), which
//     no list of dependencies says;
//   - what Next carries inside itself, copied (next/dist/compiled) or merged into its server and its scripts;
//   - what has no package among those: the fonts, and Tailwind's styles.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TEXTS = fileURLToPath(new URL("./license-texts/", import.meta.url));

export const ALLOWED = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "OFL-1.1", "CC0-1.0", "Unlicense", "BlueOak-1.0.0", "Python-2.0"]);

// Accepted for these packages only, each for a reason. Everything else under such a license stops the packing.
export const EXCEPTIONS = {
  elkjs: {
    license: "EPL-2.0",
    note: "Used unmodified by Mermaid, for the layout of some diagrams, and built into the scripts of the pages. It stays under the Eclipse Public License: Loam's own MIT license doesn't cover it. Its source code is available under the same license at https://github.com/kieler/elkjs/tree/0.9.3 (and that of the Eclipse Layout Kernel it is made from at https://github.com/eclipse/elk).",
  },
  "caniuse-lite": {
    license: "CC-BY-4.0",
    note: "Data about browsers from https://caniuse.com, used while the app is built. Listed for completeness: the package doesn't contain it.",
  },
};

// Packages that don't say everything in their own folder. `license`: the manifest names none. `text`: a file in
// scripts/license-texts/, copied from the project's repository. `sameAs`: the package whose license file covers
// this one too, being part of the same project. `note`: stands in for a text that doesn't exist. `also`: something to
// add to it.
export const OVERRIDES = {
  khroma: { license: "MIT" }, // its license file is there, only the manifest's field is missing
  "@next/env": { sameAs: "next" },
  "client-only": { sameAs: "react" },
  "rehype-katex": { text: "remark-math.txt" },
  "remark-math": { text: "remark-math.txt" },
  // Its own license file is there. This is what the code it copied from others says, in comments the build drops.
  cytoscape: { also: "Contains code by Koen Bok (Framer.js), Gaetan Renaudeau and Ralf S. Engelschall, each under the MIT license." },
  // Copied into Mermaid and its parser: not installed, so their texts are here.
  "chevrotain-allstar": { license: "MIT", text: "chevrotain-allstar.txt" },
  fastdom: { license: "MIT", text: "fastdom.txt" },
  "js-yaml": { license: "MIT", text: "js-yaml.txt" },
  langium: { license: "MIT", text: "langium.txt" },
  "path-browserify": { license: "MIT", text: "path-browserify.txt" },
  "vscode-jsonrpc": { license: "MIT", text: "vscode-languageserver-node.txt" },
  "vscode-languageserver-protocol": { license: "MIT", text: "vscode-languageserver-node.txt" },
  "vscode-languageserver-textdocument": { license: "MIT", text: "vscode-languageserver-node.txt" },
  "vscode-languageserver-types": { license: "MIT", text: "vscode-languageserver-node.txt" },
  "vscode-uri": { license: "MIT", text: "vscode-uri.txt" },
  // Inside Next.
  "@edge-runtime/cookies": { text: "edge-runtime.txt" },
  "@edge-runtime/ponyfill": { text: "edge-runtime.txt" },
  "@edge-runtime/primitives": { text: "edge-runtime.txt" },
  "@mswjs/interceptors": { license: "MIT", text: "interceptors.txt" },
  "hash.js": { license: "MIT", text: "hash.js.txt" },
  "image-detector": { license: "MIT", sameAs: "next" },
  "next-devtools": { license: "MIT", sameAs: "next" },
  "next-server": { license: "MIT", sameAs: "next" },
  undici: { license: "MIT", text: "undici.txt" },
  llhttp: { license: "MIT", text: "llhttp.txt" },
  "string-hash": { note: "To the extent possible by law, The Dark Sky Company, LLC has waived all copyright and related or neighboring rights to this library: http://creativecommons.org/publicdomain/zero/1.0/" },
};

// What a package copied from others carries in turn, where nothing in the code says so.
const INSIDE = {
  "vscode-uri": [{ name: "path-browserify", version: "1.0.1" }],
  undici: [{ name: "llhttp", version: "" }],
};

// Packages that keep the texts of what they carry in a folder of their own: whose each file is, and its license. A file
// not named here stops the packing, so nothing new gets in unseen.
export const CARRIED = {
  unpdf: {
    folder: "dist/licenses",
    files: {
      LICENSE_PDFJS: ["PDF.js", "Apache-2.0"],
      LICENSE_PDFJS_JBIG2: ["PDF.js (JBIG2 decoder)", "Apache-2.0"],
      LICENSE_PDFJS_OPENJPEG: ["PDF.js (OpenJPEG decoder)", "BSD-2-Clause"],
      LICENSE_PDFJS_QCMS: ["PDF.js (qcms)", "MIT"],
      LICENSE_JBIG2: ["PDFium (JBIG2)", "BSD-3-Clause"],
      LICENSE_OPENJPEG: ["OpenJPEG", "BSD-2-Clause"],
      LICENSE_QCMS: ["qcms", "MIT"],
      LICENSE_BROTLI: ["Brotli", "MIT"],
    },
  },
};
export function carriedBy(name, dir, { folder, files } = CARRIED[name]) {
  return readdirSync(join(dir, folder)).map((file) => {
    const [label, declared] = files[file] ?? [file];
    return { name: `${label}, in ${name}`, version: "", text: readFileSync(join(dir, folder, file), "utf8").trim(), declared: declared ?? "of an unknown file" };
  });
}

// "(MPL-2.0 OR Apache-2.0)" lets the user of the code choose: the first allowed one is taken. Anything joined by
// AND, or not on the list, gives null.
export function chooseLicense(expression, allowed = ALLOWED) {
  const options = String(expression ?? "").replace(/^\((.*)\)$/, "$1").split(/\s+OR\s+/);
  return options.find((license) => allowed.has(license)) ?? null;
}

// Next's copies often name no license in their manifest: the text says which it is.
export function licenseOf(text) {
  if (/Permission is hereby granted, free of charge/.test(text)) return "MIT";
  if (/Apache License\s+Version 2\.0/.test(text)) return "Apache-2.0";
  return null;
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const names = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .flatMap((e) => (e.name.startsWith("@") ? readdirSync(join(dir, e.name)).map((sub) => `${e.name}/${sub}`) : [e.name]))
    : [];

function readText(dir) {
  if (!existsSync(dir)) return "";
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|unlicense|notice)([.-](?!.*\.(m?js|ts)$).*)?$/i.test(f));
  return files.sort().map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
}

// The packages Next merged into the files the package carries: named in its server's source maps, and in the
// imports of the scripts it adds to every page.
function mergedIntoNext(next, carriedNext) {
  const found = new Set();
  const runtimes = join(carriedNext, "dist", "compiled", "next-server");
  for (const file of existsSync(runtimes) ? readdirSync(runtimes).filter((f) => f.endsWith(".js")) : []) {
    // No map would mean not knowing what is inside: reading it fails, and so does the packing.
    for (const source of json(join(next, "dist", "compiled", "next-server", `${file}.map`)).sources) {
      const name = /\/compiled\/((?:@[^/]+\/)?[^/]+)\//.exec(source)?.[1];
      if (name) found.add(name);
    }
  }
  for (const part of ["client", "shared"]) {
    for (const file of readdirSync(join(next, "dist", part), { recursive: true })) {
      if (!file.endsWith(".js")) continue;
      for (const [, name] of readFileSync(join(next, "dist", part, file), "utf8").matchAll(/next\/dist\/compiled\/((?:@[\w.-]+\/)?[\w.-]+)/g)) found.add(name);
    }
  }
  return found;
}

// The packages whose code was copied into the files of the one in `dir` when that was built: esbuild leaves a
// comment above each piece, "// ../node_modules/.pnpm/langium@4.4.0/node_modules/langium/lib/syntax-tree.js".
// Where the comments were dropped, the older kind of module still has its path: __commonJS({"../node_modules/…/x.js"(…
export function copiedInto(dir) {
  const found = new Map();
  for (const file of existsSync(dir) ? readdirSync(dir, { recursive: true }) : []) {
    // Its own node_modules has packages with an entry of their own.
    if (!/\.[cm]?js$/.test(file) || /(^|[/\\])node_modules[/\\]/.test(file) || !statSync(join(dir, file)).isFile()) continue;
    const comments = readFileSync(join(dir, file), "utf8").matchAll(/(?:^\/\/ |\{")(?:\.\.\/)*node_modules\/(?:\.pnpm\/([^/\s]+)\/node_modules\/)?((?:@[^/\s]+\/)?[^/\s]+)\//gm);
    for (const [, folder, name] of comments) found.set(name, /[^@]@(\d[^_(]*)/.exec(folder ?? "")?.[1] ?? found.get(name) ?? "");
  }
  return [...found].map(([name, version]) => ({ name, version }));
}

// Everything to name: [{ name, version, dir, declared, from }]. `out` is the package's folder, being put together.
export function distributed({ root = ROOT, out }) {
  const list = new Map();
  const add = (item) => list.set(`${item.name}@${item.version}`, list.get(`${item.name}@${item.version}`) ?? item);
  const lock = json(join(root, "package-lock.json")).packages;
  for (const [path, entry] of Object.entries(lock)) {
    // Optional ones are compiled for one system (the image library): the package leaves them out, and one that got
    // in all the same is found below.
    if (!path || entry.dev || entry.devOptional || entry.optional) continue;
    const dir = join(root, path);
    add({ name: path.replace(/^.*node_modules\//, ""), version: entry.version, dir, declared: entry.license ?? json(join(dir, "package.json")).license });
  }
  for (const { name, dir } of [...list.values()]) if (CARRIED[name]) carriedBy(name, dir).forEach(add);
  const carried = join(out, "node_modules");
  for (const name of names(carried)) {
    const manifest = json(join(carried, name, "package.json"));
    // The text is taken from the full package: Next copies only what the server needs, which a license isn't.
    const full = join(root, "node_modules", name);
    const same = existsSync(full) && json(join(full, "package.json")).version === manifest.version;
    add({ name, version: manifest.version, dir: same ? full : join(carried, name), declared: manifest.license });
  }
  // Only those not named yet: another version of the same package has the same license.
  const named = new Set([...list.values()].map((item) => item.name));
  const next = join(root, "node_modules", "next");
  // Of Next only what is carried counts: it comes with much more that the build leaves out.
  for (const dir of [...[...list.values()].map((item) => item.dir).filter((d) => d !== next), join(carried, "next")]) {
    for (const item of copiedInto(dir).flatMap((copy) => [copy, ...(INSIDE[copy.name] ?? [])])) if (!named.has(item.name)) add(item);
  }
  const inside = new Set([...names(join(carried, "next", "dist", "compiled")), ...mergedIntoNext(next, join(carried, "next"))]);
  for (const name of inside) {
    const dir = join(next, "dist", "compiled", name);
    const manifest = existsSync(join(dir, "package.json")) ? json(join(dir, "package.json")) : {};
    add({ name, version: manifest.version ?? "(inside Next.js)", dir, declared: manifest.license });
  }
  const tailwind = join(root, "node_modules", "tailwindcss");
  add({ name: "tailwindcss", version: json(join(tailwind, "package.json")).version, dir: tailwind, declared: "MIT" });
  add({ name: "Adobe CMap resources", version: "", text: readFileSync(join(root, "public", "cmaps", "LICENSE"), "utf8").trim(), declared: "BSD-3-Clause" });
  add({ name: "Geist and Geist Mono (fonts)", version: "", text: readFileSync(join(TEXTS, "geist.txt"), "utf8").trim(), declared: "OFL-1.1" });
  return [...list.values()];
}

// Each one with its license and the text of it, and what is wrong with those that can't be distributed.
export function check(items, { root = ROOT, exceptions = EXCEPTIONS, overrides = OVERRIDES } = {}) {
  const problems = [];
  const entries = [];
  for (const item of items) {
    const override = overrides[item.name] ?? {};
    const exception = exceptions[item.name];
    let text = item.text ?? (item.dir ? readText(item.dir) : "");
    if (!text && override.text) text = readFileSync(join(TEXTS, override.text), "utf8").trim();
    if (!text && override.sameAs) text = readText(join(root, "node_modules", override.sameAs));
    const declared = item.declared ?? override.license ?? licenseOf(text);
    const license = exception && exception.license === declared ? declared : chooseLicense(declared);
    const label = `${item.name} ${item.version}`.trim();
    if (!license) problems.push(`${label}: ${declared ? `the license ${declared} isn't on the list` : "no license named"}`);
    if (!text && !override.note) problems.push(`${label}: no license text`);
    entries.push({ label, name: item.name, license, declared, text, note: exception?.note ?? override.note ?? override.also });
  }
  entries.sort((a, b) => a.label.localeCompare(b.label, "en"));
  return { entries, problems };
}

export function render(entries) {
  // Many share one text to the letter: it is printed once, under all their names.
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.license}\n${e.text}\n${e.note ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const line = (e) => `- ${e.label}: ${e.license}${e.declared && e.declared !== e.license ? ` (chosen from ${e.declared})` : ""}`;
  const sections = [...groups.values()].map((group) => {
    const { note, text } = group[0];
    // A fence longer than any inside the text.
    const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return [`## ${group.map((e) => e.label).join(", ")}`, `License: ${group[0].license}`, ...(note ? [note] : []), ...(text ? [`${fence}text\n${text}\n${fence}`] : [])].join("\n\n");
  });
  return `# Third-party licenses

Loam is distributed under the MIT license (see LICENSE). Its npm package also contains the work of others, under the
licenses below. The list is made by scripts/licenses.mjs, and may name packages of which little or nothing is left in
the built app.

${entries.map(line).join("\n")}

${sections.join("\n\n")}
`;
}

// The whole of it, for pack.mjs: { markdown, entries, problems }.
export function thirdPartyLicenses({ root = ROOT, out }) {
  const { entries, problems } = check(distributed({ root, out }), { root });
  return { entries, problems, markdown: render(entries) };
}
