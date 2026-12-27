// Exporting chats to files and importing them, from the dialog.
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { chatInSidebar, clickHidden, lastReply, openApp, replies, seedChat, unique, userMessages } from "./helpers";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Import and export chats" });
const openDialog = (page: Page) => page.getByRole("button", { name: "Import and export chats" }).click();
async function download(page: Page, button: string | RegExp) {
  const downloading = page.waitForEvent("download");
  await dialog(page).getByRole("button", { name: button }).click();
  const file = await downloading;
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), "utf8") };
}
const choose = (page: Page, name: string, contents: unknown) =>
  dialog(page)
    .getByLabel("Files to import")
    .setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(typeof contents === "string" ? contents : JSON.stringify(contents)) });

test("a chat is exported to read and to import again, and comes back after it was deleted", async ({ page, api }) => {
  const title = unique("travels");
  await seedChat(api, [title]);
  await openApp(page);
  await openDialog(page);
  await expect(dialog(page).getByRole("button", { name: /^This chat/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await chatInSidebar(page, title).click();
  await expect(lastReply(page)).toContainText(title);

  await openDialog(page);
  const markdown = await download(page, "This chat, Markdown");
  expect(markdown.name).toMatch(/^travels-.*\.md$/);
  expect(markdown.text).toContain(`# ${title}`);
  expect(markdown.text).toContain("## You");
  expect(markdown.text).toContain("## fake:latest");
  const json = await download(page, "This chat, JSON");
  await expect(dialog(page).getByRole("status")).toContainText(json.name);
  await page.keyboard.press("Escape");

  const row = chatInSidebar(page, title);
  await clickHidden(row, page.getByRole("button", { name: `Delete chat "${title}"` }));
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);

  await openDialog(page);
  await choose(page, json.name, json.text);
  const question = dialog(page).getByRole("group", { name: "Import these chats?" });
  await expect(question).toContainText("1 chat from Loam, with 2 messages.");
  await expect(row).toHaveCount(0);
  await question.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("1 chat imported.");
  await page.keyboard.press("Escape");
  await row.click();
  await expect(replies(page)).toHaveCount(1);
  await expect(lastReply(page)).toContainText(title);
});

test("chats of another app are imported with their versions, and go on here", async ({ page }) => {
  const title = unique("from elsewhere");
  const node = (id: string, parent: string | null, role: string, text: string) => [id, { id, parent, message: { author: { role }, create_time: Date.now() / 1000, content: { content_type: "text", parts: [text] } } }];
  await openApp(page);
  await openDialog(page);
  await choose(page, "conversations.json", [
    { title, create_time: Date.now() / 1000, mapping: Object.fromEntries([node("u", null, "user", "A question"), node("a", "u", "assistant", "One answer"), node("b", "u", "assistant", "**Another** answer")]), current_node: "b" },
    { name: "A folder" },
  ]);
  await expect(dialog(page)).toContainText("1 chat from ChatGPT, with 3 messages.");
  await expect(dialog(page)).toContainText("1 entry without a conversation will be skipped.");
  await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("1 chat imported.");
  await page.keyboard.press("Escape");
  await chatInSidebar(page, title).click();
  await expect(userMessages(page)).toHaveText(/A question/);
  await expect(lastReply(page).locator("strong")).toHaveText("Another");
  await lastReply(page).getByRole("button", { name: "Previous version" }).click();
  await expect(lastReply(page)).toContainText("One answer");
});

test("a file Loam can't read is refused with the reason", async ({ page }) => {
  await openApp(page);
  await openDialog(page);
  await choose(page, "user.json", { id: "me" });
  await expect(dialog(page).getByRole("alert")).toHaveText("user.json can't be imported: Loam doesn't know this kind of file.");
  await choose(page, "notes.json", "hello");
  await expect(dialog(page).getByRole("alert")).toHaveText("notes.json can't be imported: it isn't a JSON file.");
  await expect(dialog(page).getByRole("button", { name: "Choose files…" })).toBeEnabled();
});
