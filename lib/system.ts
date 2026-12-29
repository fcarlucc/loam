import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import type { GpuInfo, SystemInfo } from "./types";

// What this computer has to run models with: chip, memory, and a graphics card with memory of its own if there
// is one. A Mac is never asked: Apple silicon shares its memory with the GPU, and on an Intel Mac the engines
// don't use the graphics card at all (see memoryFor in lib/catalog.ts).

const MIB = 1024 ** 2;
// Below this a "card" is the processor's own graphics borrowing some RAM: no place for a model.
const MIN_GPU_BYTES = 2 * 1024 ** 3;

// Several cards hold a model together: their memory adds up.
function together(cards: GpuInfo[]): GpuInfo | null {
  const usable = cards.filter((c) => c.memoryBytes >= MIN_GPU_BYTES);
  const memoryBytes = usable.reduce((sum, c) => sum + c.memoryBytes, 0);
  if (!usable.length) return null;
  const names = [...new Set(usable.map((c) => c.name))];
  const name = usable.length === 1 ? usable[0].name : names.length === 1 && names[0] ? `${usable.length} × ${names[0]}` : `${usable.length} graphics cards`;
  return { name, memoryBytes };
}

// The output of `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`: a line per card,
// "NVIDIA GeForce RTX 4070, 12282" (MiB).
export function parseNvidiaSmi(text: string): GpuInfo | null {
  const cards = text
    .split("\n")
    .map((line) => /^(.*),\s*(\d+)\s*$/.exec(line.trim()))
    .filter((m) => m !== null)
    .map((m) => ({ name: m[1].trim().replace(/^NVIDIA\s+/i, "") || null, memoryBytes: Number(m[2]) * MIB }));
  return together(cards);
}

function nvidiaGpu(): Promise<GpuInfo | null> {
  return new Promise((resolve) => {
    execFile("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { timeout: 3000 }, (err, stdout) =>
      resolve(err ? null : parseNvidiaSmi(stdout)),
    );
  });
}

// Linux lists graphics cards under /sys/class/drm; AMD's driver says how much memory each one has. The comments in the
// calls tell the build that these are no files of the project: without them it would carry the whole folder along.
export async function sysfsGpu(root = "/sys/class/drm"): Promise<GpuInfo | null> {
  let entries: string[];
  try {
    entries = await readdir(/* turbopackIgnore: true */ root);
  } catch {
    return null;
  }
  const cards: GpuInfo[] = [];
  for (const entry of entries.filter((e) => /^card\d+$/.test(e))) {
    try {
      const memoryBytes = Number((await readFile(/* turbopackIgnore: true */ join(root, entry, "device", "mem_info_vram_total"), "utf8")).trim());
      const vendor = (await readFile(/* turbopackIgnore: true */ join(root, entry, "device", "vendor"), "utf8").catch(() => "")).trim().toLowerCase();
      if (Number.isFinite(memoryBytes)) cards.push({ name: vendor === "0x1002" ? "AMD graphics card" : "Graphics card", memoryBytes });
    } catch {}
  }
  return together(cards);
}

async function findGpu(): Promise<GpuInfo | null> {
  if (process.platform === "darwin") return null;
  return (await nvidiaGpu()) ?? (process.platform === "linux" ? await sysfsGpu() : null);
}

// None of this changes while the app runs: worked out once.
let cached: Promise<SystemInfo> | undefined;
export function systemInfo(): Promise<SystemInfo> {
  cached ??= (async () => {
    // Where the system doesn't name the chip (Linux on ARM), Node says "unknown".
    const chip = os.cpus()[0]?.model?.trim();
    return { chip: chip && chip !== "unknown" ? chip : null, memoryBytes: os.totalmem(), platform: process.platform, arch: process.arch, gpu: await findGpu() };
  })();
  return cached;
}
