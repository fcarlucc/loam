// Compacting a chat whose context is nearly full: by hand from the warning, or automatically before sending.
import type { Page } from "@playwright/test";
import { expect, test, type ApiClient } from "./fixtures";
import { ask, chooseModel, composer, lastReply, openApp, requestsFor, say, sendButton, sidebar, unique, userMessages } from "./helpers";

const HEADING = "Summary of the earlier part of this conversation.";

// A chat that fills most of the fake model's 8K context: a long message, and its even longer echo.
async function fullChat(api: ApiClient, tag: string) {
  const res = await api.post("/api/chat", { chatId: null, model: "fake:latest", settings: {}, content: `${tag} ${"word ".repeat(6000)}` });
  expect(res.ok).toBe(true);
  await res.text();
}

async function openChat(page: Page, tag: string) {
  await openApp(page);
  await sidebar(page).getByRole("button", { name: new RegExp(`^${tag}`) }).click();
  await expect(lastReply(page)).toBeVisible();
}

test("a nearly full chat can be compacted, and the next reply reads the summary", async ({ page, api, ollama }) => {
  const tag = unique("full");
  await fullChat(api, tag);
  await openChat(page, tag);

  const warning = page.getByText("close to the model's context limit");
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Compact the chat" }).click();
  await expect(page.getByTestId("summary-note")).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(page.getByText("Compacted: the next reply reads the summary")).toBeVisible();

  await page.getByRole("button", { name: "Show summary" }).click();
  await expect(page.getByLabel("Summary")).toContainText("Summarize the conversation below");
  await page.getByRole("button", { name: "Hide summary" }).click();

  const next = unique("after");
  await ask(page, next);
  const [request] = requestsFor(ollama, say(next));
  expect(request.body.messages?.[0].role).toBe("system");
  expect(request.body.messages?.[0].content).toContain(HEADING);
  expect(request.body.messages?.map((m) => m.role)).toEqual(["system", "user"]);

  // Undo: the model reads the whole conversation again.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("summary-note")).toHaveCount(0);
});

test("with automatic compacting on, the chat is compacted before the next message goes", async ({ page, api, ollama }) => {
  const tag = unique("auto");
  await fullChat(api, tag);
  await openChat(page, tag);

  await page.getByRole("button", { name: /^Chat settings/ }).click();
  await page.getByRole("checkbox", { name: /Compact automatically/ }).check();
  await page.getByRole("button", { name: "Close chat settings" }).click();

  const next = unique("held");
  const before = ollama.requests.length;
  await composer(page).fill(say(next));
  await composer(page).press("Enter");
  await expect(lastReply(page)).toContainText(next);
  await expect(sendButton(page)).toBeVisible();
  await expect(page.getByTestId("summary-note")).toBeVisible();

  // First the summary (in pieces: the conversation is long), then the message, which reads it.
  const chats = ollama.since(before).filter((r) => r.path === "/api/chat");
  expect(chats.length).toBeGreaterThan(1);
  expect(chats.map((r) => r.body.stream)).toEqual([...chats.slice(1).map(() => false), true]);
  expect(chats.at(-1)?.body.messages?.[0].content).toContain(HEADING);
});

test("a message held for compacting waits for a file still being read, and goes with it", async ({ page, api }) => {
  const { japanesePdf } = await import("../unit/helpers/pdf.mjs");
  const tag = unique("heldfile");
  await fullChat(api, tag);
  await openChat(page, tag);
  await page.getByRole("button", { name: /^Chat settings/ }).click();
  await page.getByRole("checkbox", { name: /Compact automatically/ }).check();
  await page.getByRole("button", { name: "Close chat settings" }).click();
  await chooseModel(page, "loading:latest"); // slow enough to attach something meanwhile
  // The file can't be read until this lets it.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.context().route("**/cmaps/**", async (route) => {
    await held;
    await route.continue();
  });
  const next = unique("held");
  await composer(page).fill(say(next));
  await composer(page).press("Enter");
  const summarizing = page.getByRole("status").filter({ hasText: "Summarizing the older messages" });
  await expect(summarizing).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await (await chooser).setFiles({ name: "late.pdf", mimeType: "application/pdf", buffer: japanesePdf() });
  await expect(page.getByText("Reading the files…")).toBeVisible();
  await expect(summarizing).toHaveCount(0, { timeout: 30_000 });
  await expect(composer(page)).toHaveValue(say(next));
  release();
  await expect(lastReply(page)).toContainText(next, { timeout: 15_000 });
  await expect(userMessages(page).last().getByRole("link", { name: /late\.pdf/ })).toBeVisible();
});

for (const when of ["while", "after"] as const) {
  test(`a message held for compacting stays in the box if its file is refused ${when} the summary is written`, async ({ page, api, ollama }) => {
    const { japanesePdf, pdf } = await import("../unit/helpers/pdf.mjs");
    const tag = unique("refused");
    await fullChat(api, tag);
    await openChat(page, tag);
    await page.getByRole("button", { name: /^Chat settings/ }).click();
    await page.getByRole("checkbox", { name: /Compact automatically/ }).check();
    await page.getByRole("button", { name: "Close chat settings" }).click();
    await chooseModel(page, "loading:latest");
    // A scan is refused at once; the other can't be read, which is known only when this lets it.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.context().route("**/cmaps/**", async (route) => {
      await held;
      await route.abort();
    });
    const draft = say(unique("held"));
    const before = ollama.requests.length;
    await composer(page).fill(draft);
    await composer(page).press("Enter");
    const summarizing = page.getByRole("status").filter({ hasText: "Summarizing the older messages" });
    await expect(summarizing).toContainText("Your message goes as soon as the summary is in.");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach files" }).click();
    await (await chooser).setFiles({ name: "late.pdf", mimeType: "application/pdf", buffer: when === "while" ? pdf([null]) : japanesePdf() });
    const refusal = page.getByRole("alert").filter({ hasText: "late.pdf: " });
    if (when === "while") {
      await expect(refusal).toBeVisible();
      await expect(summarizing).not.toContainText("Your message goes");
    }
    await expect(summarizing).toHaveCount(0, { timeout: 30_000 });
    release();
    await expect(refusal).toBeVisible();
    await expect(page.getByTestId("summary-note")).toBeVisible();

    await page.waitForTimeout(500); // time enough to go, if it were to
    await expect(refusal).toBeVisible();
    await expect(composer(page)).toHaveValue(draft);
    await expect(userMessages(page)).toHaveCount(1);
    expect(ollama.since(before).filter((r) => r.path === "/api/chat" && r.body.stream !== false)).toEqual([]);
    await expect(sendButton(page)).toBeEnabled();
  });
}

test("cancelling an automatic compaction keeps the message in the box, unsent", async ({ page, api, ollama }) => {
  const tag = unique("cancel");
  await fullChat(api, tag);
  await openChat(page, tag);
  await page.getByRole("button", { name: /^Chat settings/ }).click();
  await page.getByRole("checkbox", { name: /Compact automatically/ }).check();
  await page.getByRole("button", { name: "Close chat settings" }).click();
  await expect(page.getByText("just send your next message: the chat is compacted before it goes")).toBeVisible();
  // The "loading" model takes 2.5 s to answer, time enough to cancel.
  await chooseModel(page, "loading:latest");

  const draft = say(unique("held"));
  const before = ollama.requests.length;
  await composer(page).fill(draft);
  await composer(page).press("Enter");
  const status = page.getByRole("status").filter({ hasText: "Summarizing the older messages" });
  await expect(status).toContainText("Your message goes as soon as the summary is in.");
  await status.getByRole("button", { name: "Cancel" }).click();
  await expect(status).toHaveCount(0);

  // Nothing was sent, and the message is still there to send or change.
  await expect(composer(page)).toHaveValue(draft);
  await expect(userMessages(page)).toHaveCount(1);
  await page.waitForTimeout(3000); // past the moment the summary would have come back
  expect(ollama.since(before).filter((r) => r.path === "/api/chat" && r.body.stream !== false)).toEqual([]);
  await expect(page.getByTestId("summary-note")).toHaveCount(0);
});

test("with an engine that doesn't report its context, the latest reply still offers to compact", async ({ page, api }) => {
  const { startFakeOpenAI } = await import("../e2e/helpers/fake-openai.mjs");
  const openai = await startFakeOpenAI();
  const added = await (await api.post("/api/engines", { name: "Fake LM Studio", kind: "openai", baseUrl: `${openai.url}/v1` })).json();
  try {
    // A long conversation: a few thousand tokens, of a context size the server never tells.
    const tag = unique("openai");
    let chatId: number | null = null;
    for (const content of [`${tag} ${"word ".repeat(2500)}`, "And then?"]) {
      const res = await api.post("/api/chat", { chatId, engine: added.engine.id, model: "fake-7b", settings: {}, content });
      expect(res.ok).toBe(true);
      chatId = Number(res.headers.get("X-Chat-Id"));
      await res.text();
    }
    // Not openApp: with a second engine, the sidebar lists engines instead of Ollama's status line.
    await page.goto("/");
    await sidebar(page).getByRole("button", { name: new RegExp(`^${tag}`) }).click();
    await expect(lastReply(page)).toBeVisible();
    await expect(page.getByText("close to the model's context limit")).toHaveCount(0);
    await lastReply(page).getByRole("button", { name: "Compact", exact: true }).click();
    await expect(page.getByTestId("summary-note")).toBeVisible();
  } finally {
    await api.delete(`/api/engines/${added.engine.id}`);
    await openai.close();
  }
});

test("the command palette compacts a chat, and only one that can be", async ({ page, api }) => {
  // The test browser reports Windows, so the palette opens with Ctrl+K (see tests/ui/shortcuts.spec.ts).
  const searchPalette = async (query: string) => {
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Command", exact: true }).fill(query);
  };
  const entry = page.getByRole("option", { name: "Compact chat" });

  await openApp(page);
  await searchPalette("compact");
  await expect(entry).toHaveCount(0); // a new chat has nothing to compact
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Temporary chat" }).click();
  await ask(page, unique("temporary"));
  await searchPalette("compact");
  await expect(entry).toHaveCount(0); // a temporary chat is never compacted
  await page.keyboard.press("Escape");

  const tag = unique("palette");
  await fullChat(api, tag);
  await openChat(page, tag); // reloads the page, so the sidebar lists the chat made through the API
  await searchPalette("compact");
  await expect(entry).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("summary-note")).toBeVisible();
  await searchPalette("compact");
  await expect(entry).toHaveCount(0); // just compacted: nothing new to fold
});
