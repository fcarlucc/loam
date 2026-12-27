// The chat list: renaming, deleting, and full-text search across every message.
import { expect, test } from "./fixtures";
import { chatInSidebar, chatTitle, clickHidden, openApp, seedChat, sidebar, startChat, unique } from "./helpers";

test("a chat can be renamed from the sidebar", async ({ page }) => {
  await openApp(page);
  const title = unique("name me");
  const renamed = unique("renamed");
  await startChat(page, title);

  await clickHidden(chatInSidebar(page, title), page.getByRole("button", { name: `Rename chat "${title}"` }));
  const input = page.getByRole("textbox", { name: "Chat title" });
  await expect(input).toHaveValue(title);
  await input.fill(renamed);
  await input.press("Enter");

  await expect(chatInSidebar(page, renamed)).toHaveAttribute("aria-current", "page");
  await expect(chatInSidebar(page, title)).toHaveCount(0);
  await expect(chatTitle(page)).toHaveText(renamed);

  await page.reload();
  await expect(chatInSidebar(page, renamed)).toBeVisible();
});

test("deleting a chat asks first, then removes it for good", async ({ page }) => {
  await openApp(page);
  const title = unique("delete me");
  await startChat(page, title);
  const deleteButton = page.getByRole("button", { name: `Delete chat "${title}"` });
  const confirm = page.getByRole("group", { name: `Delete chat "${title}"?` });

  await clickHidden(chatInSidebar(page, title), deleteButton);
  await expect(confirm).toContainText("Delete this chat?");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(chatInSidebar(page, title)).toBeVisible();

  await clickHidden(chatInSidebar(page, title), deleteButton);
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(chatInSidebar(page, title)).toHaveCount(0);
  // The deleted chat was open: the app is back on a new chat.
  await expect(chatTitle(page)).toHaveText("New chat");
  await expect(page.getByRole("heading", { name: "How can I help?" })).toBeVisible();

  await page.reload();
  await expect(sidebar(page)).toBeVisible();
  await expect(chatInSidebar(page, title)).toHaveCount(0);
});

test("full-text search opens the right chat at the right message", async ({ page, api }) => {
  // A long chat with the word in a message in the middle: opening the chat at its top or at its end would both
  // leave that message out of view.
  const needle = unique("needle").replace(/\s/g, "");
  const filler = (n: number) => Array.from({ length: 150 }, (_, i) => `w${n}x${i}`).join(" ");
  const exchanges = Array.from({ length: 9 }, (_, i) => filler(i));
  exchanges[4] = `${needle} ${filler(4)}`;
  const { id, messages } = await seedChat(api, exchanges);
  const target = messages.find((m) => m.role === "user" && m.content.includes(needle))!;
  const { chats } = (await (await api.get("/api/chats")).json()) as { chats: { id: number; title: string }[] };
  const title = chats.find((c) => c.id === id)!.title;

  await openApp(page);
  await page.getByRole("searchbox", { name: "Search chats" }).fill(needle);
  const results = page.getByRole("list", { name: "Search results" });
  // The word is in one message and in its reply: two hits, each quoting it.
  await expect(results.getByRole("listitem")).toHaveCount(2);
  const hit = results.getByRole("button").filter({ hasText: "· you" });
  await expect(hit).toContainText(title);
  await expect(hit.locator("mark")).toHaveText(needle);

  await hit.click();
  await expect(chatTitle(page)).toHaveText(title);
  await expect(page.locator(`[data-message-id="${target.id}"]`)).toBeInViewport();
  await expect(page.locator(`[data-message-id="${messages[0].id}"]`)).not.toBeInViewport();
  await expect(page.locator(`[data-message-id="${messages.at(-1)!.id}"]`)).not.toBeInViewport();

  // Back to the list.
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(results).toHaveCount(0);
  await expect(chatInSidebar(page, title)).toHaveAttribute("aria-current", "page");
});

test("a pinned chat stays at the top, from its row or from the palette", async ({ page, api }) => {
  await openApp(page);
  const kept = unique("keep me");
  const newer = unique("newer");
  await startChat(page, kept);
  const pinned = sidebar(page).locator("section").filter({ has: page.getByRole("heading", { name: "Pinned" }) });
  const row = pinned.getByRole("button", { name: kept, exact: true });
  const button = page.getByRole("button", { name: `Pin chat "${kept}"` });
  await expect(pinned).toHaveCount(0);

  // With the keyboard, which stays on the button although the row moves.
  await button.focus();
  await button.press("Enter");
  await expect(row).toBeVisible();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toBeFocused();

  await page.getByRole("button", { name: "New chat", exact: true }).first().click();
  await startChat(page, newer);
  await expect(sidebar(page).getByRole("heading").first()).toHaveText("Pinned");
  await expect(pinned.getByRole("button", { name: newer, exact: true })).toHaveCount(0);
  await page.reload();
  await expect(row).toBeVisible();

  await row.click();
  await expect(chatTitle(page)).toHaveText(kept);
  await page.keyboard.press((await page.evaluate(() => /mac/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform))) ? "Meta+k" : "Control+k");
  await page.getByRole("combobox", { name: "Command", exact: true }).fill("unpin");
  await expect(page.getByRole("option", { name: "Unpin chat" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(pinned).toHaveCount(0);
  await expect(chatInSidebar(page, kept)).toBeVisible();

  const { chats } = (await (await api.get("/api/chats")).json()) as { chats: { title: string; pinned: boolean }[] };
  expect(chats.find((c) => c.title === kept)?.pinned).toBe(false);
});
