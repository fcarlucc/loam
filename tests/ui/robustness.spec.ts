// What goes wrong around the app: an engine that dies in the middle of a reply, a download that fails.
import { expect, test } from "./fixtures";
import { lastReply, openApp, sendButton, unique } from "./helpers";

test("an engine that dies mid-reply: said so, what was written is kept, and the next message works", async ({ page, ollama }) => {
  await openApp(page);
  await page.getByTitle("Choose model").click();
  await page.locator("button[aria-pressed]").and(page.getByRole("button", { name: "slow:latest", exact: true })).click();
  const text = unique("dies");
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(lastReply(page)).toContainText("tick 5");
  try {
    await ollama.pause();
    await expect(page.getByRole("main").getByRole("alert").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);
    await expect(lastReply(page)).toContainText("tick 5");
  } finally {
    await ollama.resume();
  }
  await page.reload();
  await page.getByRole("button", { name: new RegExp(text) }).first().click();
  await expect(lastReply(page)).toContainText("tick 5");
  await expect(sendButton(page)).toBeVisible();
});

test("an engine that dies during a comparison leaves both answers settled", async ({ page, ollama }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Compare models" }).click();
  await page.getByRole("combobox", { name: "Model A" }).selectOption({ label: "slow:latest" });
  await page.getByRole("combobox", { name: "Model B" }).selectOption({ label: "fake:latest" });
  await page.getByRole("textbox", { name: "Prompt for both models" }).fill("go");
  await page.getByRole("button", { name: "Ask both models" }).click();
  await expect(page.getByRole("region", { name: "Answer from slow:latest" })).toContainText("tick 5");
  try {
    await ollama.pause();
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  } finally {
    await ollama.resume();
  }
});

test("a download that fails says why, also when the engine dies halfway", async ({ page, ollama }) => {
  const add = async (name: string) => {
    await page.getByTitle("Choose model").click();
    await page.getByRole("button", { name: /^Add (another model|a model to Ollama)/ }).first().click();
    await page.getByRole("textbox", { name: "Model name" }).fill(name);
    await page.getByRole("textbox", { name: "Model name" }).press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: /^Download/ }).click();
  };
  await openApp(page);
  await add("missing-model");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("file does not exist");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The engine dies while a model downloads: it is told, not left at a percentage for ever.
  await add("large-model");
  await expect(page.getByRole("dialog").getByRole("progressbar", { name: /^Downloading/ })).toBeVisible();
  try {
    await ollama.pause();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  } finally {
    await ollama.resume();
  }
});

test("a database that can't be opened: the page says why, not that there are no chats", async ({ page }) => {
  const reason = "This database was written by a newer version of Loam (schema 9, this version knows up to 3). Update Loam to open it.";
  await page.route("**/api/chats", (route) => route.fulfill({ status: 500, json: { error: reason } }));
  await openApp(page);
  const chats = page.getByRole("navigation", { name: "Saved chats" });
  await expect(chats.getByRole("alert")).toContainText(reason);
  await expect(chats).not.toContainText("No saved chats");
});
