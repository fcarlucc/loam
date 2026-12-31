// Discover models: which ones this computer can run, and which one for what. What is estimated and what was
// measured are told apart.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { ask, chatTitle, modelPicker, openApp, unique } from "./helpers";

const GB = 1024 ** 3;
const computer = (page: Page, info: object) =>
  page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Test chip", memoryBytes: 16 * GB, platform: "darwin", arch: "arm64", gpu: null, ...info } }));
const models = (page: Page) => page.getByRole("list", { name: "Models" }).getByRole("listitem");
const model = (page: Page, label: string) => models(page).and(page.getByLabel(label, { exact: true }));

async function openDiscover(page: Page) {
  await openApp(page);
  await page.getByRole("button", { name: "Discover models" }).click();
  await expect(page.getByRole("heading", { name: "Discover models" })).toBeVisible();
  await expect(models(page).first()).toBeVisible();
}

test.afterEach(({ ollama }) => ollama.restoreModels());

for (const [name, info, line, fit] of [
  ["a Mac", {}, "Test chip, 16 GB of memory", "Runs well"],
  ["a PC with a graphics card", { platform: "linux", arch: "x64", gpu: { name: "GeForce RTX 4070", memoryBytes: 6 * GB } }, "Test chip, 16 GB of memory, GeForce RTX 4070 with 6 GB", "Runs slowly"],
  ["a PC without one", { platform: "linux", arch: "x64" }, "Test chip, 16 GB of memory, no graphics card found", "Runs slowly"],
] as const) {
  test(`on ${name} the list is judged against its memory`, async ({ page }) => {
    await computer(page, info);
    await openDiscover(page);
    await expect(page.getByText(line, { exact: true })).toBeVisible();
    await expect(model(page, "Qwen 3.5 9B")).toContainText(`${fit} (estimate): needs about 8 GB of memory while running`);
    await expect(model(page, "GPT-OSS 120B")).toContainText("Too big");
    await expect(models(page).first()).toContainText("Runs well"); // the best fit first
    await expect(models(page).last()).toContainText("Too big");
  });
}

test("the filters work together, and can be cleared when nothing is left", async ({ page }) => {
  await computer(page, {});
  await openDiscover(page);
  const all = await models(page).count();
  await page.getByRole("combobox", { name: "Good for" }).selectOption("Coding");
  await page.getByRole("combobox", { name: "Download size" }).selectOption("5 to 15 GB");
  await expect(model(page, "MiMo V2.6 9B")).toBeVisible();
  await expect(model(page, "Gemma 4 12B")).toHaveCount(0); // the right size, not for code
  await expect(model(page, "Qwen 3.8 27B")).toHaveCount(0); // for code, too large
  await expect(page.getByRole("status").filter({ hasText: /^\d+ models, the best fit first$/ })).toBeVisible();

  await page.getByRole("combobox", { name: "Download size" }).selectOption("Up to 5 GB");
  await expect(models(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear the filters" }).click();
  await expect(models(page)).toHaveCount(all);
});

test("a model is downloaded from the list, marked as installed, and one click from a chat", async ({ page }) => {
  await computer(page, {});
  await openApp(page);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command", exact: true }).fill("discover");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Download LFM3 1.7B" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Download" }).click();
  await page.getByRole("button", { name: "Chat with LFM3 1.7B" }).click();
  await expect(chatTitle(page)).toHaveText("New chat");
  await expect(modelPicker(page)).toContainText("lfm3:1.7b");
  await ask(page, unique("discovered"));
});

test("a speed is shown only where it was measured, and says so", async ({ page, api }) => {
  await computer(page, {});
  await api.json("/api/ollama/pull", { method: "POST", body: { engine: "ollama", name: "granite4.2:3b" } }).catch(() => null);
  await expect.poll(async () => (await api.post("/api/benchmark", { engine: "ollama", model: "granite4.2:3b" })).status).toBe(200);
  await openDiscover(page);
  await expect(model(page, "Granite 4.2 3B")).toContainText(/[\d.]+ tok\/s measured here on \d+ \w+ \d{4}/);
  await expect(model(page, "Llama 3.2 3B")).not.toContainText("tok/s");
  await api.json("/api/benchmark", { method: "DELETE" });
});

test("on a Mac the chip counts: a large model that fits can be slow, and the list and the download agree", async ({ page }) => {
  await computer(page, { chip: "Apple M2 Pro", memoryBytes: 32 * GB });
  await openDiscover(page);
  await expect(model(page, "Qwen 3.8 27B")).toContainText("Runs slowly (estimate)");
  await expect(model(page, "Gemma 4 26B for Mac")).toContainText("Tight fit");
  for (const [label, text] of [["Qwen 3.8 27B", "expect it to be slow"], ["Gemma 4 26B for Mac", "slowly if other apps use a lot of memory"]] as const) {
    await page.getByRole("button", { name: `Download ${label}`, exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(text);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("the builds for a Mac aren't listed on a PC", async ({ page }) => {
  await computer(page, { platform: "linux", arch: "x64", memoryBytes: 64 * GB, gpu: { name: "GeForce RTX 4090", memoryBytes: 24 * GB } });
  await openDiscover(page);
  await expect(model(page, "Gemma 4 26B")).toBeVisible();
  await expect(model(page, "Gemma 4 26B for Mac")).toHaveCount(0);
});

test("a model that measured slow is called slow, and the benchmark says what to try instead", async ({ page }) => {
  await computer(page, { chip: "Apple M2 Pro", memoryBytes: 32 * GB });
  const run = (id: number, name: string, tokensPerSecond: number) => ({
    id, engine: "ollama", model: name, createdAt: Date.UTC(2026, 0, id), cold: false, tokens: 300, tokensPerSecond, promptPerSecond: 100, loadMs: 0, totalMs: 9000, protocol: 2, details: null,
  });
  await page.route("**/api/benchmark", (route) => route.fulfill({ json: { prompt: "Why?", results: [run(3, "qwen3.8:27b", 7.5), run(2, "gemma4:31b", 6), run(1, "qwen3.5:9b", 8)] } }));
  await openDiscover(page);
  await expect(model(page, "Qwen 3.5 9B")).toContainText("Runs slowly (measured here)");
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await page.getByRole("tab", { name: "Benchmark" }).click();
  const advice = page.getByRole("note", { name: "A quicker model" }).filter({ hasText: "GPT-OSS 20B" });
  await expect(advice).toContainText("gemma4:31b, qwen3.8:27b wrote fewer than 10 tokens a second here. GPT-OSS 20B should be quicker on this Mac (an estimate).");
  await advice.getByRole("button", { name: "See it in Discover models" }).click();
  await expect(page.getByRole("heading", { name: "Discover models" })).toBeVisible();
});
