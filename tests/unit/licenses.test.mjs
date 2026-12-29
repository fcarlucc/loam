// Which licenses the npm package may carry, and what stops it from being made (scripts/licenses.mjs).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { carriedBy, check, chooseLicense, copiedInto, distributed, EXCEPTIONS, licenseOf, render } from "../../scripts/licenses.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIT = "Permission is hereby granted, free of charge, to any person";

describe("the licenses of what the package carries", () => {
  let dir;
  const none = { exceptions: {}, overrides: {} };
  const pkg = (name, files = {}) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(path, file), text);
    return { name, version: "1.0.0", dir: path };
  };
  before(() => (dir = mkdtempSync(join(tmpdir(), "loam-licenses-"))));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("a choice is taken where there is one; a license not on the list is not", () => {
    assert.equal(chooseLicense("MIT"), "MIT");
    assert.equal(chooseLicense("(MPL-2.0 OR Apache-2.0)"), "Apache-2.0");
    for (const bad of ["GPL-3.0", "LGPL-3.0-or-later", "Apache-2.0 AND LGPL-3.0-or-later", "MPL-2.0", "UNLICENSED", undefined]) assert.equal(chooseLicense(bad), null, bad);
  });

  it("a manifest that names no license is read from the text, or refused", () => {
    assert.equal(licenseOf(MIT), "MIT");
    assert.equal(licenseOf("All rights reserved"), null);
    assert.deepEqual(check([pkg("plain", { LICENSE: MIT })], none).problems, []);
    assert.deepEqual(check([pkg("reserved", { LICENSE: "All rights reserved" })], none).problems, ["reserved 1.0.0: no license named"]);
  });

  it("a missing text and an unexpected license are both problems", () => {
    assert.deepEqual(check([{ ...pkg("bare"), declared: "MIT" }], none).problems, ["bare 1.0.0: no license text"]);
    assert.match(check([{ ...pkg("copyleft", { LICENSE: "GPL" }), declared: "GPL-3.0" }], none).problems[0], /GPL-3\.0 isn't on the list/);
    // A script that is merely called "license" is no text.
    assert.equal(check([{ ...pkg("script", { "license-update.mjs": "x" }), declared: "MIT" }], none).problems.length, 1);
  });

  it("an exception is for one package under one license, not for the license", () => {
    const exceptions = { known: { license: "EPL-2.0", note: "Source: somewhere" } };
    const known = { ...pkg("known", { LICENSE: "EPL" }), declared: "EPL-2.0" };
    assert.deepEqual(check([known], { exceptions, overrides: {} }).problems, []);
    assert.equal(check([{ ...known, declared: "GPL-3.0" }], { exceptions, overrides: {} }).problems.length, 1);
    assert.equal(check([{ ...known, name: "other" }], { exceptions, overrides: {} }).problems.length, 1);
    assert.match(render(check([known], { exceptions, overrides: {} }).entries), /Source: somewhere/);
  });

  it("one text shared by many is printed once, under all their names", () => {
    const { entries } = check([pkg("b", { LICENSE: MIT }), pkg("a", { "license.md": MIT })], none);
    const text = render(entries);
    assert.equal(text.split(MIT).length, 2);
    assert.match(text, /## a 1\.0\.0, b 1\.0\.0/);
  });

  it("code that a package copied from others is found, and stops the packing until its license is known", () => {
    const { dir: path } = pkg("bundler", {
      "index.mjs": "var a;\n// ../../node_modules/.pnpm/langium@4.4.0/node_modules/langium/lib/a.js\nvar b;\n// ../../node_modules/.pnpm/@scope+x@1.2.3_peer@9.0.0/node_modules/@scope/x/b.js\n// node_modules/plain/c.js\n",
      "index.d.ts": "// node_modules/types-only/a.js\n",
    });
    assert.deepEqual(copiedInto(path), [
      { name: "langium", version: "4.4.0" },
      { name: "@scope/x", version: "1.2.3" },
      { name: "plain", version: "" },
    ]);
    assert.deepEqual(check([{ name: "plain", version: "2.0.0" }], none).problems, ["plain 2.0.0: no license named", "plain 2.0.0: no license text"]);
  });

  it("code copied in is recognized with its comments dropped too", () => {
    const { dir: path } = pkg("minified", { "index.js": 'var a=__commonJS({"../../node_modules/.pnpm/undici@6.21.0/node_modules/undici/lib/global.js"(e,A){}});b("node_modules/other/x.js")' });
    assert.deepEqual(copiedInto(path), [{ name: "undici", version: "6.21.0" }]);
  });

  it("a text nobody has looked at, among those a package carries, stops the packing", () => {
    const { dir: path } = pkg("reader", { LICENSE_KNOWN: MIT, LICENSE_NEW: MIT });
    const { problems } = check(carriedBy("reader", path, { folder: ".", files: { LICENSE_KNOWN: ["Known", "MIT"] } }), none);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^LICENSE_NEW, in reader/);
  });

  it("the source of what is under the EPL is pointed at in the version that is carried", () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, "node_modules", "elkjs", "package.json"), "utf8"));
    assert.ok(EXCEPTIONS.elkjs.note.includes(`https://github.com/kieler/elkjs/tree/${version} `), `elkjs is now ${version}: check that its repository has that tag, and update the note`);
  });

  it("every package the app needs to run is named, with nothing wrong", () => {
    // `dir` stands for a package being put together that carries nothing of its own yet.
    const items = distributed({ root: ROOT, out: join(dir, "nothing") });
    assert.deepEqual(check(items, { root: ROOT }).problems, []);
    const named = new Set(items.map((i) => i.name));
    for (const name of Object.keys(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).dependencies)) assert.ok(named.has(name), name);
    for (const name of ["highlight.js", "d3-shape", "elkjs", "dompurify", "tailwindcss", "Geist and Geist Mono (fonts)",
      // Not dependencies: copied into Mermaid's files.
      "langium", "chevrotain-allstar", "vscode-jsonrpc", "vscode-uri", "path-browserify", "fastdom", "js-yaml",
      // Inside the library that reads PDFs.
      "PDF.js, in unpdf", "OpenJPEG, in unpdf"]) assert.ok(named.has(name), name);
  });
});
