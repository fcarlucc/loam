// How well a model fits this computer (lib/catalog.ts), and how the graphics card is read (lib/system.ts).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CATALOG, catalogFor, catalogModel, fitDetail, fitFor, memoryFor, modelBudgetGb } from "../../lib/catalog.ts";
import { parseNvidiaSmi, sysfsGpu } from "../../lib/system.ts";

const GB = 1024 ** 3;
const fits = (memory, sizes) => sizes.map((size) => fitFor(size, memory));

const mac = (chip, gb) => memoryFor({ chip, memoryBytes: gb * GB, platform: "darwin", arch: "arm64", gpu: null });

test("a Mac whose chip isn't known is judged by its memory: three quarters can hold a model", () => {
  const mac = memoryFor({ chip: "Apple M99 Pro", memoryBytes: 32 * GB, platform: "darwin", arch: "arm64", gpu: null });
  assert.deepEqual(mac, { kind: "unified", ramGb: 32 });
  assert.equal(modelBudgetGb(mac), 24);
  assert.deepEqual(fits(mac, [4.9, 17.7, 20, 43]), ["good", "good", "tight", "too-big"]);
});

test("on Apple silicon the chip decides whether a model that fits is slow", () => {
  assert.deepEqual(mac("Apple M2 Pro", 32), { kind: "unified", ramGb: 32, gbPerSecond: 200 });
  // 200 GB/s: 10 tokens a second with 14 GB to read for each. What doesn't fit is too big before it is slow.
  assert.deepEqual(fits(mac("Apple M2 Pro", 32), [4.9, 13.9, 17.7, 20, 43]), ["good", "good", "slow", "slow", "too-big"]);
  assert.deepEqual(fits(mac("Apple M4 Max", 64), [17.7, 20.4]), ["good", "good"]);
  assert.deepEqual(fits(mac("Apple M4", 32), [8.0, 17.7]), ["good", "slow"]);
  assert.deepEqual(fits(mac("Apple M1", 16), [3.3, 6.6]), ["good", "slow"]);
  assert.match(fitDetail("slow", mac("Apple M2 Pro", 32)), /this chip/);
});

test("Apple's chips are told apart, the lower figure where one name has two; any other isn't guessed", () => {
  const speed = (chip) => mac(chip, 32).gbPerSecond;
  assert.deepEqual(["Apple M1", "Apple M3 Pro", "Apple M3 Max", "Apple M4 Max", "Apple M5 Max", "Apple M5 Ultra"].map(speed), [68, 150, 300, 410, 460, 1228]);
  for (const chip of [null, "Apple M9", "Apple M4 Ultra", "Apple M1 (Virtual)", "Apple A18 Pro", "Test chip"]) {
    assert.deepEqual(mac(chip, 32), { kind: "unified", ramGb: 32 }, chip);
  }
});

test("a mixture of experts isn't slow for its size, but still has to fit", () => {
  const m = catalogModel("gemma4:26b");
  assert.equal(m.mixture, true);
  assert.deepEqual([24, 32, 64].map((gb) => fitFor(m, mac("Apple M2 Pro", gb))), ["too-big", "tight", "good"]);
  assert.equal(fitFor(m.sizeGb, mac("Apple M2 Pro", 64)), "slow", "the size alone, as for a model that isn't known");
});

test("the builds for Apple silicon are offered only there", () => {
  const offered = (memory) => catalogFor(memory).filter((m) => m.appleSilicon).length;
  assert.ok(offered(mac("Apple M2 Pro", 32)) > 0);
  for (const memory of [null, { kind: "cpu", ramGb: 32, intelMac: true }, { kind: "gpu", ramGb: 64, gpuGb: 24 }]) assert.equal(offered(memory), 0);
  assert.ok(CATALOG.filter((m) => m.name.endsWith("-mlx")).every((m) => m.appleSilicon));
});

test("an Intel Mac runs models on the processor, whatever its graphics card", () => {
  const intel = memoryFor({ chip: "Intel Core i9", memoryBytes: 32 * GB, platform: "darwin", arch: "x64", gpu: null });
  assert.deepEqual(intel, { kind: "cpu", ramGb: 32, intelMac: true });
  // 19.2 GB of the memory can go to a model; only small ones are said to run well
  assert.deepEqual(fits(intel, [2.0, 4.9, 17.7, 20]), ["good", "slow", "slow", "too-big"]);
  assert.match(fitDetail("slow", intel), /on an Intel Mac it runs on the processor/);
});

test("a graphics card on a Mac is not asked about", () => {
  const mac = memoryFor({ chip: null, memoryBytes: 16 * GB, platform: "darwin", arch: "arm64", gpu: { name: "Radeon Pro", memoryBytes: 8 * GB } });
  assert.equal(mac.kind, "unified");
  const intel = memoryFor({ chip: null, memoryBytes: 16 * GB, platform: "darwin", arch: "x64", gpu: { name: "Radeon Pro", memoryBytes: 8 * GB } });
  assert.equal(intel.kind, "cpu");
});

test("with a graphics card, its memory decides: fits, nearly fills it, spills into the processor, too big", () => {
  const pc = memoryFor({ chip: "Ryzen 7", memoryBytes: 32 * GB, platform: "linux", arch: "x64", gpu: { name: "GeForce RTX 4070", memoryBytes: 12 * GB } });
  assert.equal(pc.kind, "gpu");
  assert.equal(modelBudgetGb(pc), 12);
  // needs: 6.4, 10.5, 12 (10.5 + 1.5), 21.5, 44.5 GB against 12 GB on the card and 19.2 GB of RAM beside it
  assert.deepEqual(fits(pc, [4.9, 9.0, 10.5, 20, 43]), ["good", "good", "tight", "slow", "too-big"]);
  assert.match(fitDetail("slow", pc), /graphics card's memory/);
  assert.match(fitDetail("tight", pc), /nearly fills the graphics card/);
});

test("more memory in the computer doesn't make a model fit the card", () => {
  const small = memoryFor({ chip: null, memoryBytes: 64 * GB, platform: "win32", arch: "x64", gpu: { name: null, memoryBytes: 8 * GB } });
  assert.equal(fitFor(9.0, small), "slow");
  assert.equal(fitFor(4.9, small), "good");
});

test("without a graphics card only small models run well", () => {
  const pc = memoryFor({ chip: "Core i5", memoryBytes: 16 * GB, platform: "linux", arch: "x64", gpu: null });
  assert.deepEqual(pc, { kind: "cpu", ramGb: 16 });
  // 9.6 GB of the memory can go to a model
  assert.deepEqual(fits(pc, [2.0, 4.9, 9.0]), ["good", "slow", "too-big"]);
  assert.match(fitDetail("slow", pc), /without a graphics card/);
});

test("nvidia-smi: one card", () => {
  assert.deepEqual(parseNvidiaSmi("NVIDIA GeForce RTX 4070, 12282\n"), { name: "GeForce RTX 4070", memoryBytes: 12282 * 1024 ** 2 });
});

test("nvidia-smi: several cards add up", () => {
  assert.deepEqual(parseNvidiaSmi("NVIDIA GeForce RTX 3090, 24576\r\nNVIDIA GeForce RTX 3090, 24576\r\n"), {
    name: "2 × GeForce RTX 3090",
    memoryBytes: 2 * 24576 * 1024 ** 2,
  });
  assert.equal(parseNvidiaSmi("Tesla T4, 15360\nNVIDIA A100, 40960")?.name, "2 graphics cards");
});

test("nvidia-smi: anything else means no card", () => {
  for (const text of ["", "NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.", "name, [N/A]", "Some Card, 512"]) {
    assert.equal(parseNvidiaSmi(text), null, text);
  }
});

test("Linux: AMD cards are read from /sys, and the processor's own graphics don't count", async () => {
  const root = await mkdtemp(join(tmpdir(), "loam-drm-"));
  const card = async (name, files) => {
    await mkdir(join(root, name, "device"), { recursive: true });
    for (const [file, text] of Object.entries(files)) await writeFile(join(root, name, "device", file), text);
  };
  try {
    assert.equal(await sysfsGpu(root), null, "no cards");
    await card("card0", { vendor: "0x1002\n", mem_info_vram_total: `${512 * 1024 ** 2}\n` }); // integrated
    await card("card0-DP-1", {}); // a connector, not a card
    assert.equal(await sysfsGpu(root), null, "integrated graphics alone");
    await card("card1", { vendor: "0x1002\n", mem_info_vram_total: `${16 * GB}\n` });
    await card("card2", { vendor: "0x8086\n" }); // no memory reported
    assert.deepEqual(await sysfsGpu(root), { name: "AMD graphics card", memoryBytes: 16 * GB });
    assert.equal(await sysfsGpu(join(root, "missing")), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
