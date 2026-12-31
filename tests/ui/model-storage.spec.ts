// Choosing where the models are kept. What the server does with the choice is tested in tests/unit/model-storage.test.mjs
// and tests/e2e/lifecycle.test.mjs: here it is played by the test, as real disks and a restart of Ollama are out of reach.
import type { Page } from "@playwright/test";
import type { ModelStorage } from "../../lib/types";
import { expect, test } from "./fixtures";
import { openApp } from "./helpers";

const GB = 1e9;
const OWN: ModelStorage = {
  applies: "live",
  folder: null,
  external: false,
  ownFolder: "/home/me/.ollama/models",
  ownFromEnv: false,
  problem: null,
  freeBytes: 40 * GB,
  disks: [{ name: "Pocket", path: "/Volumes/Pocket", freeBytes: 900 * GB }],
};
const ON_DISK: ModelStorage = { ...OWN, folder: "/Volumes/Pocket/ollama-models", external: true, freeBytes: 900 * GB };

async function play(page: Page, first: ModelStorage, answer: (folder: string | null) => ModelStorage | string) {
  const state = { now: first, asked: [] as (string | null)[] };
  await page.route("**/api/ollama/storage", async (route) => {
    if (route.request().method() !== "PUT") return route.fulfill({ json: state.now });
    const { folder } = route.request().postDataJSON() as { folder: string | null };
    state.asked.push(folder);
    const next = answer(folder);
    if (typeof next === "string") return route.fulfill({ status: 400, json: { error: next } });
    state.now = next;
    await route.fulfill({ json: next });
  });
  await openApp(page);
  await page.getByRole("button", { name: "Models & memory" }).click();
  return { state, section: page.getByRole("region", { name: /Where models are kept/ }) };
}

test("models are on this computer until another disk is chosen, and can come back", async ({ page }) => {
  const { state, section } = await play(page, OWN, (folder) => (folder ? ON_DISK : OWN));
  await expect(section.getByText("On this computer")).toBeVisible();
  await expect(section.getByText("/home/me/.ollama/models")).toBeVisible();
  await expect(section.getByRole("button", { name: "Use this computer's models" })).toHaveCount(0);

  await section.getByRole("button", { name: "Choose another folder" }).click();
  await section.getByRole("button", { name: /^Pocket/ }).click();
  await expect(section.getByText("On another disk")).toBeVisible();
  await expect(section.getByText("/Volumes/Pocket/ollama-models")).toBeVisible();
  await expect(section.getByRole("button", { name: "Stop Ollama to unplug the disk" })).toBeVisible();

  await section.getByRole("button", { name: "Use this computer's models" }).click();
  await expect(section.getByText("On this computer")).toBeVisible();
  expect(state.asked).toEqual(["/Volumes/Pocket", null]);
});

test("with Homebrew the choice counts from the next start, and until then the page says what is in use", async ({ page }) => {
  const own: ModelStorage = { ...OWN, applies: "restart" };
  const { section } = await play(page, own, (folder) => (folder ? { ...own, folder: ON_DISK.folder, external: true } : own));
  await section.getByRole("button", { name: "Choose another folder" }).click();
  await section.getByRole("button", { name: /^Pocket/ }).click();
  await expect(section.getByText(/Quit Loam and start it again to use/)).toContainText("/Volumes/Pocket/ollama-models");
  await expect(section.getByText("On this computer")).toBeVisible();
  await expect(section.getByText("On another disk")).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Stop Ollama to unplug the disk" })).toHaveCount(0);
  await section.getByRole("button", { name: "Use this computer's models" }).click();
  await expect(section.getByText(/Quit Loam and start it again/)).toHaveCount(0);
});

test("a folder that can't be used is explained, and nothing changes", async ({ page }) => {
  const { section } = await play(page, { ...OWN, disks: [] }, () => "That folder doesn't exist. Is the disk connected?");
  await section.getByRole("button", { name: "Choose another folder" }).click();
  await expect(section.getByText("No external disk is connected.")).toBeVisible();
  await section.getByLabel("Or the full path of a folder").fill("/nowhere");
  await section.getByRole("button", { name: "Use folder" }).click();
  await expect(section.getByRole("alert")).toHaveText("That folder doesn't exist. Is the disk connected?");
  await expect(section.getByText("On this computer")).toBeVisible();
});

test("a disk that isn't connected is said, with the way back", async ({ page }) => {
  const problem = "Your models are in /Volumes/Pocket/ollama-models, which isn't there.";
  const { section } = await play(page, { ...ON_DISK, problem, freeBytes: null, disks: [] }, () => OWN);
  await expect(section.getByRole("alert")).toHaveText(problem);
  await section.getByRole("button", { name: "Use this computer's models" }).click();
  await expect(section.getByText("On this computer")).toBeVisible();
  await expect(section.getByRole("alert")).toHaveCount(0);
});

test("where Loam doesn't start Ollama the choice isn't offered", async ({ page }) => {
  const { section } = await play(page, { ...OWN, applies: "no", ownFolder: null, freeBytes: null }, () => OWN);
  await expect(section.getByText("In Ollama's own folder")).toBeVisible();
  await expect(section.getByText(/Loam didn't start this Ollama/)).toBeVisible();
  await expect(section.getByRole("button")).toHaveCount(0);
});
