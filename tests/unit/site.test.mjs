// The website (site/, built by scripts/site.mjs): complete, with nothing from outside, and with commands that exist.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { build, forInstall } from "../../scripts/site.mjs";

const root = new URL("../../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const pages = {};
let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "loam-site-"));
  await build(dir, "clone");
  pages.clone = readFileSync(join(dir, "index.html"), "utf8");
  pages.npm = forInstall(read("site/index.html"), "npm");
});
after(() => rm(dir, { recursive: true, force: true }));

test("every file the page uses is there, and none comes from another site", () => {
  const html = pages.clone;
  const used = [...html.matchAll(/(?:src|srcset)="([^"]+)"|<link [^>]*href="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
  const styles = [...readFileSync(join(dir, "style.css"), "utf8").matchAll(/url\("?([^")]+)/g)].map((m) => m[1]);
  assert.ok(used.length > 10 && styles.length === 2);
  for (const file of [...used, ...styles]) {
    assert.doesNotMatch(file, /^(https?:)?\/\//, file);
    assert.ok(existsSync(join(dir, file)), file);
  }
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=/, "the policy would block it");
});

test("the links inside the page lead somewhere, and those to the project's files too", () => {
  for (const html of Object.values(pages)) {
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), id);
    for (const [, file] of html.matchAll(/loam\/blob\/main\/([^"#]+)/g)) assert.ok(existsSync(new URL(file, root)), file);
  }
});

test("each page has the commands of one way to install, and they exist", () => {
  const { scripts } = JSON.parse(read("package.json"));
  assert.doesNotMatch(pages.clone, /loam-ai|<!-- (if|end):/);
  assert.doesNotMatch(pages.npm, /git clone|npm run|<!-- (if|end):/);
  const run = [...pages.clone.matchAll(/npm run ([\w:]+)/g)].map((m) => m[1]);
  assert.ok(run.length >= 3);
  for (const name of run) assert.ok(scripts[name], name);
  const help = read("docs/INSTALL.md");
  for (const [, option] of pages.npm.matchAll(/loam (--[\w-]+)/g)) assert.ok(help.includes(option), option);
});
