#!/usr/bin/env node
// Makes every picture of the brand from its two drawings, so that none is edited by hand:
//
//   docs/brand/icon.svg         the icon: the letter L in three layers of ground
//   docs/brand/icon-small.svg   the same in two thicker layers, for 16 and 24 pixels, where three would blur
//
//   npm run brand
//
// Writes the app's icon and favicon, the logo, the icons a desktop app needs (macOS .icns, Windows .ico) and
// the picture GitHub shows when the repository is shared (it uses docs/screenshots/chat-dark.png, so run
// `npm run showcase` first if the interface changed).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const at = (...parts) => join(ROOT, ...parts);
const full = readFileSync(at("docs/brand/icon.svg"));
const small = readFileSync(at("docs/brand/icon-small.svg"));

// The icon at `size` pixels: the two-layer drawing up to 24, the three-layer one above.
const png = (size) => sharp(size <= 24 ? small : full, { density: Math.max(72, (72 * size) / 1024) }).resize(size, size).png().toBuffer();

// An .ico file holding these sizes (each one a PNG, which every system from Windows Vista on reads).
async function ico(sizes) {
  const images = await Promise.all(sizes.map(png));
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2); // an icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(sizes[i] % 256, entry); // width; 0 means 256
    header.writeUInt8(sizes[i] % 256, entry + 1); // height
    header.writeUInt16LE(1, entry + 4); // colour planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

// macOS draws app icons on a 1024 grid with the tile at 824, leaving room around it.
async function macIcon(size) {
  const tile = Math.round((size * 824) / 1024);
  const margin = Math.floor((size - tile) / 2);
  return sharp(await png(tile))
    .extend({ top: margin, left: margin, bottom: size - tile - margin, right: size - tile - margin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

async function icns(file) {
  if (process.platform !== "darwin") return console.log("[brand] skipped the .icns: it is made with macOS's iconutil");
  const dir = join(mkdtempSync(join(tmpdir(), "loam-icon-")), "Loam.iconset");
  mkdirSync(dir);
  for (const size of [16, 32, 128, 256, 512]) {
    writeFileSync(join(dir, `icon_${size}x${size}.png`), await macIcon(size));
    writeFileSync(join(dir, `icon_${size}x${size}@2x.png`), await macIcon(size * 2));
  }
  execFileSync("iconutil", ["-c", "icns", dir, "-o", file]);
  rmSync(join(dir, ".."), { recursive: true, force: true });
}

// 1280×640, the size GitHub asks for.
async function socialPreview(file) {
  const { chromium } = await import("playwright");
  const data = (buffer, type) => `data:${type};base64,${buffer.toString("base64")}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
    await page.setContent(`<style>
      * { box-sizing: border-box }
      body { margin: 0; width: 1280px; height: 640px; overflow: hidden; color: #e9e9ec;
        font-family: -apple-system, "SF Pro Display", "Helvetica Neue", "Segoe UI", sans-serif;
        background: radial-gradient(900px 520px at 82% 110%, rgb(255 77 66 / .22), transparent 70%), linear-gradient(160deg, #2c2d31 0%, #1c1d20 55%, #121214 100%) }
      .text { position: absolute; left: 84px; top: 92px; width: 520px }
      .brand { display: flex; align-items: center; gap: 20px; font-size: 46px; font-weight: 650; letter-spacing: -.02em }
      .brand img { width: 84px; height: 84px }
      h1 { margin: 54px 0 0; font-size: 62px; line-height: 1.04; letter-spacing: -.035em; font-weight: 680 }
      p { margin: 26px 0 0; font-size: 25px; line-height: 1.36; color: #b4b5bd }
      .no { position: absolute; left: 84px; bottom: 74px; display: flex; gap: 12px; font-size: 19px; color: #ff8a7f }
      .no span { padding: 8px 15px; border: 1px solid rgb(255 107 95 / .4); border-radius: 999px; background: rgb(255 77 66 / .1) }
      .shot { position: absolute; left: 668px; top: 96px; width: 980px; border-radius: 16px; border: 1px solid #3b3c42; box-shadow: 0 30px 80px rgb(0 0 0 / .55) }
    </style>
    <img class="shot" src="${data(readFileSync(at("docs/screenshots/chat-dark.png")), "image/png")}">
    <div class="text">
      <div class="brand"><img src="${data(full, "image/svg+xml")}">Loam</div>
      <h1>Your private AI workspace.</h1>
      <p>Discover, compare and chat with AI models running on your own hardware.</p>
    </div>
    <div class="no"><span>No cloud</span><span>No account</span><span>No telemetry</span><span>No Docker</span></div>`);
    await page.screenshot({ path: file });
  } finally {
    await browser.close();
  }
}

mkdirSync(at("docs/brand/desktop"), { recursive: true });
writeFileSync(at("app/icon.png"), await png(512)); // the sidebar, notifications, and the tab in browsers that take a PNG
writeFileSync(at("app/favicon.ico"), await ico([16, 32, 48]));
writeFileSync(at("logo.png"), await png(1024));
writeFileSync(at("docs/brand/desktop/Loam.ico"), await ico([16, 24, 32, 48, 64, 128, 256]));
await icns(at("docs/brand/desktop/Loam.icns"));
await socialPreview(at("docs/brand/social-preview.png"));
console.log("[brand] done");
