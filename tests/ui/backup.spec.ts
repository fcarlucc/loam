// Saving everything to one file, and going back to it.
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { chatInSidebar, openApp, sidebar, startChat, unique } from "./helpers";

test("a backup is saved, and restoring it brings back what was deleted since", async ({ page }) => {
  await openApp(page);
  const title = unique("precious");
  await startChat(page, title);
  const dialog = page.getByRole("dialog", { name: "Back up and restore" });

  await page.getByRole("button", { name: "Back up and restore" }).click();
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Back up…" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^loam-backup-\d{4}-\d\d-\d\d\.db$/);
  await expect(dialog.getByRole("status")).toContainText("Saved as loam-backup-");
  const backup = readFileSync(await download.path());
  await dialog.getByRole("button", { name: "Close" }).click();

  await chatInSidebar(page, title).hover();
  await page.getByRole("button", { name: `Delete chat "${title}"` }).click();
  await page.getByRole("group", { name: `Delete chat "${title}"?` }).getByRole("button", { name: "Delete" }).click();
  await expect(chatInSidebar(page, title)).toHaveCount(0);

  await page.getByRole("button", { name: "Back up and restore" }).click();
  const input = dialog.getByLabel("Backup file");
  // Something else is refused, and nothing changes.
  await input.setInputFiles({ name: "notes.db", mimeType: "application/octet-stream", buffer: Buffer.from("only some notes") });
  await expect(dialog.getByRole("alert")).toHaveText("This file isn't a Loam backup.");

  await input.setInputFiles({ name: "mine.db", mimeType: "application/octet-stream", buffer: backup });
  const confirm = dialog.getByRole("group", { name: "Restore this backup?" });
  await expect(confirm).toContainText(/mine\.db holds \d+ chats? with \d+ messages/);
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirm.getByRole("button", { name: "Replace and restore" }).click();
  await expect(dialog.getByRole("status")).toContainText("The backup is restored.");
  await dialog.getByRole("button", { name: "Open my chats" }).click();
  await expect(sidebar(page)).toBeVisible();
  await expect(chatInSidebar(page, title)).toBeVisible();
});
