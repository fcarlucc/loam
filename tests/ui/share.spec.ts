// The share dialog: a card of the latest results as PNG, JSON or Markdown, made in the page and sent nowhere.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { BenchmarkResult } from "@/lib/types";
import { expect, test } from "./fixtures";
import { openApp } from "./helpers";
import { results } from "./share-samples";

const SAMPLES = [
  { model: "aurora:3b", speed: 96.4, parameters: "3.2B", quantization: "Q4_K_M", reading: 1240, firstToken: 92 },
  { model: "meadow:8b", speed: 54.8, parameters: "8.0B", quantization: "Q4_K_M", reading: 612, firstToken: 168 },
];
const dialog = (page: Page) => page.getByRole("dialog", { name: "Share a benchmark card" });
const preview = (page: Page) => dialog(page).getByRole("img");

async function openShare(page: Page, samples: Parameters<typeof results>[0]) {
  await page.route("**/api/benchmark", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { results: results(samples), prompt: "A prompt.", protocol: 2 } }) : route.abort());
  await openApp(page);
  if (page.viewportSize()!.width < 768) await page.getByRole("button", { name: "Open sidebar" }).click();
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await page.getByRole("tab", { name: /^Benchmark/ }).click();
}
async function save(page: Page, button: string) {
  const download = page.waitForEvent("download");
  await dialog(page).getByRole("button", { name: button }).click();
  const file = await download;
  return { name: file.suggestedFilename(), content: readFileSync(await file.path()) };
}

test("a card is made and saved in three formats, and nothing leaves the page", async ({ page, app, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openShare(page, SAMPLES);
  const requests: { method: string; url: string }[] = [];
  page.on("request", (r) => requests.push({ method: r.method(), url: r.url() }));

  await page.getByRole("button", { name: "Share…" }).click();
  await expect(preview(page)).toHaveAttribute("alt", /aurora:3b 96\.4 tokens per second, meadow:8b 54\.8/);
  const svg = decodeURIComponent((await preview(page).getAttribute("src"))!);
  expect(svg.match(/data:font\/woff2;base64,/g), "both of the app's fonts are in the picture").toHaveLength(2);

  const png = await save(page, "Save PNG");
  expect(png.name).toBe("loam-benchmark-2026-12-20.png");
  expect(png.content.subarray(1, 4).toString()).toBe("PNG");
  expect([png.content.readUInt32BE(16), png.content.readUInt32BE(20)]).toEqual([2400, 1260]);

  const json = JSON.parse((await save(page, "Save JSON")).content.toString());
  expect(json.models.map((m: { model: string }) => m.model)).toEqual(["aurora:3b", "meadow:8b"]);
  expect(json.hardware, "off unless asked for").toBeUndefined();
  const markdown = (await save(page, "Save Markdown")).content.toString();
  expect(markdown).toContain("| aurora:3b | 3.2B |");
  await dialog(page).getByRole("button", { name: "Copy Markdown" }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("Markdown copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(markdown);

  await dialog(page).getByRole("checkbox", { name: /hardware/ }).check();
  await expect(preview(page)).toHaveAttribute("alt", /Example Chip/);
  expect(JSON.parse((await save(page, "Save JSON")).content.toString()).hardware.chip).toBe("Example Chip 12-core");

  const network = requests.filter((r) => !/^(data|blob):/.test(r.url));
  expect(network.filter((r) => new URL(r.url).origin !== app.url), "outside the app").toEqual([]);
  expect(network.filter((r) => r.method !== "GET"), "anything sent").toEqual([]);
});

test("the choice of models: five at most, one protocol, and the reason for what is left out", async ({ page }) => {
  const six = Array.from({ length: 6 }, (_, i) => ({ model: `model-${i}:latest`, speed: 10 + i }));
  await openShare(page, [...six, { model: "older:latest", speed: 40, protocol: 1, old: true }]);
  await page.getByRole("button", { name: "Share…" }).click();
  const box = (name: string) => dialog(page).getByRole("checkbox", { name });

  await expect(box("older:latest")).toBeDisabled();
  await expect(box("older:latest")).toHaveAccessibleDescription(/protocol 1.*Run it again/);
  await expect(box("model-0:latest")).toBeDisabled(); // the sixth
  await box("model-5:latest").uncheck();
  await box("model-0:latest").check();
  await expect(preview(page)).toHaveAttribute("alt", /model-0:latest/);
  await expect(preview(page)).not.toHaveAttribute("alt", /model-5:latest/);

  for (const i of [0, 1, 2, 3, 4]) await box(`model-${i}:latest`).uncheck();
  await expect(dialog(page)).toContainText("Choose at least one model.");
  await expect(dialog(page).getByRole("button", { name: "Save PNG" })).toBeDisabled();

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share…" })).toBeFocused();
});

test("no results, nothing to share", async ({ page }) => {
  await openShare(page, []);
  await expect(page.getByText("No benchmark run yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share…" })).toHaveCount(0);
});

const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
for (const { colorScheme, width } of [{ colorScheme: "light", width: 360 }, { colorScheme: "dark", width: 1280 }] as const) {
  test(`the dialog is accessible: ${colorScheme}, ${width} px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 740 });
    await openShare(page, [...SAMPLES, { model: `hf.co/publisher/${"long-".repeat(20)}name`, speed: 20 }, { model: "older:latest", speed: 40, protocol: 1, old: true }]);
    await page.getByRole("button", { name: "Share…" }).click();
    await expect(preview(page)).toBeVisible();
    await page.evaluate(axe);
    const found = await page.evaluate(async () => {
      const { axe } = window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } };
      const { violations } = await axe.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] });
      return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    });
    expect(found).toEqual([]);
    expect(await dialog(page).evaluate((d) => Math.max(...[d, ...d.querySelectorAll("*")].map((e) => e.getBoundingClientRect().right)) - innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("the same model on two engines can be told apart, and the user's name for an engine stays off the card", async ({ page }) => {
  const [first, second] = results([SAMPLES[0], { ...SAMPLES[0], speed: 80, engine: { name: "Private name", kind: "openai", version: null } }]);
  await page.route("**/api/benchmark", (route) => route.fulfill({ json: { results: [first, { ...second, engine: "other" }], prompt: "A prompt.", protocol: 2 } }));
  await openApp(page);
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await page.getByRole("tab", { name: /^Benchmark/ }).click();
  await page.getByRole("button", { name: "Share…" }).click();
  await expect(dialog(page).getByRole("checkbox", { name: "aurora:3b · other" })).toBeChecked();
  await expect(dialog(page).getByRole("checkbox", { name: "aurora:3b · Ollama" })).toBeChecked();
  const markdown = (await save(page, "Save Markdown")).content.toString();
  expect(markdown).toContain("OpenAI-compatible");
  expect(markdown).not.toContain("Private name");
});

test("a card of a benchmark that was really run here", async ({ page, api }) => {
  await api.json("/api/benchmark", { method: "DELETE" });
  await openApp(page);
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await page.getByRole("tab", { name: /^Benchmark/ }).click();
  await page.getByRole("checkbox", { name: "fake:latest" }).check();
  await page.getByRole("radio", { name: /^Standard/ }).check();
  await page.getByRole("button", { name: "Run benchmark" }).click();
  await expect(page.getByRole("button", { name: "Share…" })).toBeEnabled({ timeout: 20_000 });
  await page.getByRole("button", { name: "Share…" }).click();
  await expect(preview(page)).toHaveAttribute("alt", /fake:latest [\d.]+ tokens per second/);
  await dialog(page).getByRole("checkbox", { name: /hardware/ }).check(); // the result brought it
  const json = JSON.parse((await save(page, "Save JSON")).content.toString());
  const [saved] = ((await api.json("/api/benchmark")).data as { results: BenchmarkResult[] }).results;
  expect(json).toMatchObject({ protocol: 2 });
  expect(json.models[0]).toMatchObject({ model: "fake:latest", mode: "standard", generation: { runs: 5 }, parameters: "1B", quantization: "Q4_0" });
  expect(json.hardware.memoryGb).toBe(Math.round(saved.details!.hardware!.memoryBytes / 1024 ** 3));
  expect((await save(page, "Save PNG")).content.readUInt32BE(16)).toBe(2400);
  await api.json("/api/benchmark", { method: "DELETE" });
});
