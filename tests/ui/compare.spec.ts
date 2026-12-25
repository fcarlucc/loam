// The comparison says what each model is doing while it works: a slow start, reasoning and writing are told
// apart, with the time passing, so a long wait never looks like an app that stopped.
import { expect, test } from "./fixtures";
import { openApp, say, unique } from "./helpers";
import type { Page } from "@playwright/test";

const answer = (page: Page, model: string) => page.getByRole("region", { name: `Answer from ${model}` });
const status = (page: Page, model: string) => answer(page, model).getByRole("status");
const elapsed = (page: Page, model: string) => answer(page, model).getByTestId("elapsed");

async function openCompare(page: Page, a: string, b: string) {
  await openApp(page);
  await page.getByRole("button", { name: "Compare models" }).click();
  await page.getByRole("combobox", { name: "Model A" }).selectOption({ label: a });
  await page.getByRole("combobox", { name: "Model B" }).selectOption({ label: b });
}

test("each model's state is shown while it works: starting, thinking, writing", async ({ page }) => {
  await openCompare(page, "ponder:latest", "fake:latest");
  const text = unique("first second third fourth fifth sixth");
  await page.getByRole("textbox", { name: "Prompt for both models" }).fill(say(text));
  await page.getByRole("button", { name: "Ask both models" }).click();

  // Nothing has come yet: the engine loads the model. The time is counted from the moment it was asked.
  await expect(status(page, "ponder:latest")).toHaveText("Starting…");
  await expect(elapsed(page, "ponder:latest")).toHaveText(/^\s*\d/);
  await expect(status(page, "fake:latest")).toHaveText("Waiting for the other model…");

  // It reasons: said in words, with its own clock, and the thoughts are there to read while they come.
  await expect(status(page, "ponder:latest")).toHaveText("Thinking…");
  await expect(answer(page, "ponder:latest").getByTitle("The model is reasoning before it answers")).toBeVisible();
  // The clock moves on screen, but outside the status: a screen reader hears each state once, not every tick.
  await expect(elapsed(page, "ponder:latest")).toHaveText(/^\s*0\.[2-9] s|^\s*[1-9]/);
  await expect(elapsed(page, "ponder:latest")).toHaveAttribute("aria-hidden", "true");
  await expect(answer(page, "ponder:latest")).toContainText("Thinking about:");
  await expect(status(page, "fake:latest")).toHaveText("Waiting for the other model…");

  // The answer starts: the thoughts fold away with the time they took.
  await expect(status(page, "ponder:latest")).toHaveText("Writing…");
  const fold = answer(page, "ponder:latest").getByRole("button", { name: /^Thought for [\d.]+ s$/ });
  await expect(fold).toHaveAttribute("aria-expanded", "false");

  // Both done: no state left to tell, the answers and their numbers are there.
  await expect(answer(page, "fake:latest")).toContainText(text);
  await expect(answer(page, "ponder:latest")).toContainText("sixth");
  await expect(status(page, "ponder:latest")).toHaveText("");
  await expect(status(page, "fake:latest")).toHaveText("");
  // The engine counts the reasoning's tokens with the answer's: the line says so, only where it applies.
  await expect(answer(page, "ponder:latest")).toContainText(/tok\/s · \d+ tokens, reasoning included/);
  await expect(answer(page, "fake:latest")).toContainText(/tok\/s · \d+ tokens/);
  await expect(answer(page, "fake:latest")).not.toContainText("reasoning included");
  await expect(answer(page, "ponder:latest")).not.toContainText("Thinking about:");
  await fold.click();
  await expect(answer(page, "ponder:latest")).toContainText(`Thinking about: ${say(text)}`);
});

test("stopping while a model thinks says so, and keeps what it had thought", async ({ page }) => {
  await openCompare(page, "ponder:latest", "fake:latest");
  await page.getByRole("textbox", { name: "Prompt for both models" }).fill("one two three four five six seven eight nine ten");
  await page.getByRole("button", { name: "Ask both models" }).click();
  await expect(status(page, "ponder:latest")).toHaveText("Thinking…");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(status(page, "ponder:latest")).toHaveText("Stopped");
  await expect(status(page, "fake:latest")).toHaveText("Stopped");
  await expect(answer(page, "ponder:latest").getByRole("button", { name: "Reasoning" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask both models" })).toBeVisible();
});
