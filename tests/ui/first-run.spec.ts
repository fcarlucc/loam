// The first run: someone with no chats is told where they stand and given one next step, whatever is or isn't
// installed. The guide goes away by itself, and never shows to someone who has chats.
import type { Page } from "@playwright/test";
import type { EngineModels } from "@/lib/types";
import { expect, test } from "./fixtures";
import { ask, composer, modelPicker, openApp, seedChat, unique } from "./helpers";

test.use({ lastModel: null });

const guide = (page: Page) => page.getByRole("region", { name: "Getting started" });
const GB = 1024 ** 3;

// Every test here starts with no chats, on a Mac with 16 GB: what is suggested depends on the computer.
test.beforeEach(async ({ api, page }) => {
  const { chats } = (await (await api.get("/api/chats")).json()) as { chats: { id: number }[] };
  for (const c of chats) await api.delete(`/api/chats/${c.id}`);
  await onComputer(page);
});
test.afterEach(({ ollama }) => ollama.restoreModels());

const onComputer = (page: Page, more: object = {}) =>
  page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Test chip", memoryBytes: 16 * GB, platform: "darwin", arch: "arm64", gpu: null, ...more } }));

// What /api/models answers, changed from the real answer: `change` gets the engines and may be swapped later.
async function engines(page: Page, change: (list: EngineModels[]) => EngineModels[]) {
  const state = { change: change as ((list: EngineModels[]) => EngineModels[]) | null };
  await page.route("**/api/models", async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { engines: EngineModels[]; suggested: unknown };
    const list = state.change?.(data.engines) ?? data.engines;
    await route.fulfill({ json: { engines: list, suggested: list.some((e) => e.models.length > 0) ? data.suggested : null } });
  });
  return state;
}
const offline = (power: boolean) => (list: EngineModels[]) => list.map((e) => ({ ...e, online: false, models: [], supports: { ...e.supports, power } }));

test("1. no engine installed: what one is, how to get it, and it goes on by itself", async ({ page }) => {
  await onComputer(page, { ollamaMissing: true });
  const state = await engines(page, offline(false));
  await page.goto("/");
  await expect(guide(page)).toContainText("First, an engine to run the models");
  await expect(guide(page).getByText("brew install ollama")).toBeVisible();
  // A plain link, that the user opens: the page itself asks nothing of the internet (see the noInternet fixture).
  await expect(guide(page).getByRole("link", { name: /ollama\.com/ })).toHaveAttribute("href", "https://ollama.com/download");
  await guide(page).getByRole("button", { name: /LM Studio/ }).click();
  await expect(page.getByRole("dialog", { name: "Engines" })).toBeVisible();
  await page.keyboard.press("Escape");

  state.change = null; // Ollama was installed and answers, with its models
  await expect(guide(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(composer(page)).toBeEnabled();
});

test("1b. on Linux the same, without Homebrew", async ({ page }) => {
  await onComputer(page, { platform: "linux", arch: "x64", ollamaMissing: true });
  await engines(page, offline(false));
  await page.goto("/");
  await expect(guide(page).getByRole("link", { name: "Get Ollama from ollama.com" })).toBeVisible();
  await expect(guide(page)).not.toContainText("brew");
});

test("2. an engine that is stopped: one button where Loam can start it", async ({ page }) => {
  const state = await engines(page, offline(true));
  let asked: unknown;
  await page.route("**/api/ollama/power", async (route) => {
    asked = route.request().postDataJSON();
    state.change = null;
    await route.fulfill({ json: { running: true, version: "0.0.0-fake", host: "localhost" } });
  });
  await page.goto("/");
  await expect(guide(page)).toContainText("Ollama isn’t running");
  await guide(page).getByRole("button", { name: "Start it now" }).click();
  await expect(guide(page)).toHaveCount(0);
  await expect(composer(page)).toBeEnabled();
  expect(asked).toEqual({ action: "start" });
});

test("2b. where Loam can't start it, the command to run", async ({ page }) => {
  await engines(page, offline(false));
  await page.goto("/");
  await expect(guide(page).getByText("ollama serve")).toBeVisible();
  await expect(composer(page)).toHaveAttribute("placeholder", "Ollama is stopped");
  await expect(guide(page).getByRole("button", { name: "Start it now" })).toHaveCount(0);
});

test("3. an engine with no models: from one choice and one click to the first reply", async ({ page, ollama }) => {
  ollama.forgetModels();
  await page.goto("/");
  await expect(guide(page)).toContainText("Choose your first model");
  await expect(composer(page)).toHaveAttribute("placeholder", "No model yet"); // an engine is there, and running
  await expect(modelPicker(page)).toContainText("No model");
  await expect(guide(page)).toContainText("For this Mac: Test chip, 16 GB of memory.");
  await expect(guide(page).getByRole("button", { name: /^Quick start Qwen 3\.5 2B/ })).toBeVisible();
  await expect(guide(page).getByRole("button", { name: /^Best for this computer/ })).toContainText("Runs well here (an estimate)");

  // The whole list is a click away, and so is the way back.
  await guide(page).getByRole("button", { name: "See all the models for this Mac" }).click();
  await expect(page.getByRole("heading", { name: "Models for this Mac" })).toBeVisible();
  await page.getByRole("button", { name: "Close discover models" }).click();

  await guide(page).getByRole("button", { name: /^Quick start/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Download" }).click();

  // The model is selected and the message box has the keyboard: the next thing to do is type.
  await expect(guide(page)).toHaveCount(0);
  await expect(modelPicker(page)).toContainText("qwen3.5:2b");
  await expect(composer(page)).toBeFocused();
  await ask(page, unique("first"));
});

test("3b. an engine too busy to answer for a moment doesn't end the first download", async ({ page, ollama }) => {
  ollama.forgetModels();
  const state = await engines(page, (list) => list);
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/api/ollama/pull", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  await guide(page).getByRole("button", { name: /^Quick start/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Download" }).click();
  await expect(dialog.getByRole("progressbar")).toBeVisible();

  state.change = offline(true);
  // The page behind has noticed (the dialog hides it from assistive technology, hence the plain selector).
  await expect(page.locator('section[aria-label="Getting started"]')).not.toContainText("Choose your first model", { timeout: 15_000 });
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  state.change = null;
  finish();
  await expect(dialog).toHaveCount(0);
  await expect(modelPicker(page)).toContainText("qwen3.5:2b", { timeout: 15_000 });
});

test("4. models are there: straight to a new chat, with the largest that runs well selected", async ({ page }) => {
  // The real computer's memory decides on the server, so only what holds everywhere is checked here: the rule
  // itself has its unit tests (tests/unit/first-run.test.mjs).
  await openApp(page);
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "How can I help?" })).toBeVisible();
  await expect(page.getByText("Your local model is ready.")).toBeVisible();
  const { suggested } = await page.evaluate(async () => (await fetch("/api/models")).json());
  await expect(modelPicker(page)).toContainText(suggested.model);
});

test("5. several engines: all there, and a line says where to switch", async ({ page }) => {
  await engines(page, (list) => [...list, { ...list[0], id: "studio", name: "LM Studio", kind: "openai", builtin: false, models: ["other-7b"] } as EngineModels]);
  await page.goto("/");
  await expect(page.getByText(/^\d+ models on 2 engines are ready/)).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
});

test("someone with chats never gets the guide, even with nothing running or no model left", async ({ page, api, ollama }) => {
  await seedChat(api, [unique("old")]);
  ollama.forgetModels();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "How can I help?" })).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
});
