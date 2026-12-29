// Text files and images attached to a message, shown with it once sent.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { chooseModel, lastReply, openApp, png, say, send, sendButton, unique, userMessages } from "./helpers";

const attachButton = (page: Page) => page.getByRole("button", { name: "Attach files" });

async function attach(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await attachButton(page).click();
  await (await chooser).setFiles(file);
}

test("a text file is attached, shown in the composer and sent with the message", async ({ page, ollama }) => {
  await openApp(page);
  const text = unique("file");
  await attach(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Remember the milk.\n") });
  await expect(page.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
  await expect(page.getByText("notes.txt")).toBeVisible();

  await send(page, say(text));
  await expect(lastReply(page)).toContainText(text);
  await expect(sendButton(page)).toBeVisible();
  const link = userMessages(page).last().getByRole("link", { name: /notes\.txt/ });
  await expect(link).toHaveAttribute("href", /^\/api\/attachments\/\d+$/);
  await expect(page.getByRole("button", { name: "Remove notes.txt" })).toHaveCount(0);
  const saved = await page.request.get((await link.getAttribute("href"))!);
  expect(saved.ok()).toBe(true);
  expect(await saved.text()).toBe("Remember the milk.\n");
  // The model got the file inside the message.
  const sent = ollama.chats().find((r) => r.body.messages?.at(-1)?.content.includes("--- Attached file: notes.txt ---"));
  expect(sent?.body.messages?.at(-1)?.content).toContain("Remember the milk.");
});

test("a PDF is read in the page, and its text goes to the model", async ({ page, ollama }) => {
  const { pdf } = await import("../unit/helpers/pdf.mjs");
  await openApp(page);
  const text = unique("report");
  await attach(page, { name: "report.pdf", mimeType: "application/pdf", buffer: pdf([`Results of ${text}`, null]) });
  await expect(page.getByRole("button", { name: "Remove report.pdf" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "report.pdf: 1 of its 2 pages has no text" })).toBeVisible();
  await send(page, say(text));
  await expect(lastReply(page)).toContainText(text);
  await expect(sendButton(page)).toBeVisible();
  const link = userMessages(page).last().getByRole("link", { name: /report\.pdf/ });
  const saved = await page.request.get((await link.getAttribute("href"))!);
  expect(saved.headers()["content-type"]).toContain("text/plain");
  expect(await saved.text()).toBe(`Results of ${text}`);
  expect(ollama.chats().some((r) => r.body.messages?.at(-1)?.content.includes(`--- Attached file: report.pdf ---\nResults of ${text}`))).toBe(true);
});

test("a PDF in Japanese is read with the tables the app carries", async ({ page }) => {
  const { japanesePdf } = await import("../unit/helpers/pdf.mjs");
  await openApp(page);
  await attach(page, { name: "invoice.pdf", mimeType: "application/pdf", buffer: japanesePdf("Invoice 2026") });
  await expect(page.getByRole("button", { name: "Remove invoice.pdf" })).toBeVisible();
  const text = unique("invoice");
  await send(page, say(text));
  await expect(lastReply(page)).toContainText(text);
  const link = userMessages(page).last().getByRole("link", { name: /invoice\.pdf/ });
  expect(await (await page.request.get((await link.getAttribute("href"))!)).text()).toBe("Invoice 2026\n日本語");
});

test("a PDF with nothing to read is refused with the reason", async ({ page }) => {
  const { pdf } = await import("../unit/helpers/pdf.mjs");
  await openApp(page);
  for (const [name, buffer, reason] of [
    ["scan.pdf", pdf([null]), "there is no text in it"],
    ["secret.pdf", pdf(["Secret"], { encrypted: true }), "it is protected by a password"],
    ["broken.pdf", Buffer.from("not a PDF"), "couldn't read this PDF"],
  ] as const) {
    await attach(page, { name, mimeType: "application/pdf", buffer });
    await expect(page.getByRole("alert").filter({ hasText: `${name}: ${reason}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Remove ${name}` })).toHaveCount(0);
  }
});

test("an attached file can be removed before sending", async ({ page }) => {
  await openApp(page);
  await attach(page, { name: "draft.md", mimeType: "text/markdown", buffer: Buffer.from("# Draft\n") });
  await page.getByRole("button", { name: "Remove draft.md" }).click();
  await expect(page.getByText("draft.md")).toHaveCount(0);
});

test("an image is attached for a model that can see, and shown in the sent message", async ({ page, ollama }) => {
  await openApp(page);
  await chooseModel(page, "seer:latest");
  const text = unique("look");
  await attach(page, { name: "dot.png", mimeType: "image/png", buffer: png(16, 16) });
  const preview = page.getByRole("img", { name: "dot.png" });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute("src", /^data:image\/png;base64,/);

  await send(page, say(text));
  await expect(lastReply(page)).toContainText(text);
  await expect(sendButton(page)).toBeVisible();
  const image = userMessages(page).last().getByRole("img", { name: "dot.png" });
  await expect(image).toHaveAttribute("src", /^\/api\/attachments\/\d+$/);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(16);
  const sent = ollama.chats().find((r) => r.body.messages?.some((m) => m.images?.length));
  expect(sent?.body.model).toBe("seer:latest");
  expect(sent?.body.messages?.at(-1)?.images).toHaveLength(1);
});

test("an image is refused for a model that can't see", async ({ page }) => {
  await openApp(page);
  await expect(attachButton(page)).toHaveAttribute("title", "Attach text files or PDFs (this model can't see images)");
  await attach(page, { name: "dot.png", mimeType: "image/png", buffer: png(16, 16) });
  const refusal = page.getByRole("alert").filter({ hasText: "dot.png: this model can't see images" });
  await expect(refusal).toBeVisible();
  await expect(page.getByRole("img", { name: "dot.png" })).toHaveCount(0);
  await refusal.getByRole("button", { name: "Dismiss" }).click();
  await expect(refusal).toHaveCount(0);
});
