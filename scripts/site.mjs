#!/usr/bin/env node
// Builds the website in dist/site from site/ and the pictures of docs/, so that no picture is kept twice.
//
//   npm run site             the commands are those of a clone
//   npm run site -- --npm    the commands are those of the npm package: only once loam-ai is on npm
//   npm run site -- --serve  then shows it on http://127.0.0.1:4321, on this computer only
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FONTS = join(ROOT, "node_modules/next/dist/next-devtools/server/font");

// Keeps the blocks of one way to install, and drops those of the other.
export function forInstall(html, way) {
  const other = way === "npm" ? "clone" : "npm";
  return html
    .replace(new RegExp(`[ \\t]*<!-- if:${other} -->[\\s\\S]*?<!-- end:${other} -->\\n?`, "g"), "")
    .replace(new RegExp(`[ \\t]*<!-- (if|end):${way} -->\\n?`, "g"), "");
}

export async function build(out, way) {
  rmSync(out, { recursive: true, force: true });
  for (const dir of ["img", "fonts"]) mkdirSync(join(out, dir), { recursive: true });
  writeFileSync(join(out, "index.html"), forInstall(readFileSync(join(ROOT, "site/index.html"), "utf8"), way));
  for (const file of ["style.css", "site.js"]) cpSync(join(ROOT, "site", file), join(out, file));
  for (const [from, to] of [["geist-latin.woff2", "geist.woff2"], ["geist-mono-latin.woff2", "geist-mono.woff2"]]) cpSync(join(FONTS, from), join(out, "fonts", to));
  cpSync(join(ROOT, "docs/demo.gif"), join(out, "img/demo.gif"));
  cpSync(join(ROOT, "docs/brand/social-preview.png"), join(out, "img/social-preview.png"));
  await sharp(join(ROOT, "app/icon.png")).resize(128).png().toFile(join(out, "img/icon.png"));
  const shots = ["discover", "chat", "card"].flatMap((name) => ["light", "dark"].map((theme) => `${name}-${theme}`));
  shots.push("compare-dark", "benchmark-dark");
  await Promise.all(shots.map((s) => sharp(join(ROOT, `docs/screenshots/${s}.png`)).webp({ quality: 88 }).toFile(join(out, `img/${s}.webp`))));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const way = process.argv.includes("--npm") ? "npm" : "clone";
  const out = join(ROOT, "dist/site");
  await build(out, way);
  console.log(`[site] ${out}/index.html, with the commands of ${way === "npm" ? "the npm package" : "a clone"}`);
  if (process.argv.includes("--serve")) serve(out);
}

function serve(dir, port = 4321) {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2" };
  createServer((request, response) => {
    // The address is made absolute first, so that "../" can't lead out of the folder.
    const { pathname } = new URL(request.url, "http://localhost");
    try {
      const body = readFileSync(join(dir, pathname === "/" ? "index.html" : pathname));
      response.writeHead(200, { "content-type": types[extname(pathname) || ".html"] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    } catch {
      response.writeHead(404).end("Not found");
    }
  }).listen(port, "127.0.0.1", () => console.log(`[site] http://127.0.0.1:${port}   (Ctrl+C to end)`));
}
