// The blind comparison: nothing on the page tells which model wrote which answer before the vote.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { modelPicker, openApp, say, unique } from "./helpers";

const NAMES = /fake:latest|ponder:latest|thinker:latest|slow:latest|seer:latest|flaky:latest/;
const question = (page: Page) => page.getByRole("textbox", { name: "Question for the blind comparison" });
const votes = (page: Page) => page.getByRole("group", { name: "Which answer is better?" });
const answer = (page: Page, side: "A" | "B") => page.getByRole("region", { name: new RegExp(`^Answer ${side}\\b`) });

// The app with these models only, on the blind comparison. `random` fixes the draw: 0 puts the first on the left.
async function openArena(page: Page, models: string[], random?: number) {
  await page.route("**/api/models", async (route) => {
    const data = await (await route.fetch()).json();
    for (const e of data.engines) e.models = models;
    await route.fulfill({ json: data });
  });
  await openApp(page);
  await expect(modelPicker(page)).toBeVisible();
  await page.getByRole("button", { name: "Compare models" }).click();
  await page.getByRole("tab", { name: "Blind" }).click();
  await expect(page.getByRole("heading", { name: "Judge the answer, not the name" })).toBeVisible();
  if (random !== undefined) await page.evaluate((r) => (Math.random = () => r), random);
}

test.beforeEach(async ({ api }) => {
  await api.delete("/api/arena/votes");
  await api.put("/api/arena/votes", { keep: false });
});

test("a round gives nothing away until the vote, then names both models", async ({ page, api }) => {
  await openArena(page, ["fake:latest", "ponder:latest"], 0); // the quick one answers first
  const main = page.getByRole("main");
  const text = unique("the same words");
  await question(page).fill(say(text));
  // Every word of the progress is written down by the page itself: on a busy computer the first may be gone too soon.
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    new MutationObserver(() => {
      const now = document.querySelector('[data-testid="arena-progress"]')?.textContent;
      if (now && said.at(-1) !== now) said.push(now);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await question(page).press("Enter");
  await expect(main.getByTestId("arena-progress")).toBeVisible();

  // Watched while they answer: no name, no reasoning, no answer that comes before the other.
  // Everything is read from the page in one go: between two reads the second answer may come in, and be there rightly.
  for (;;) {
    const { html, answers } = await main.evaluate((el) => ({ html: el.innerHTML, answers: el.querySelectorAll('[aria-label^="Answer "]').length }));
    if (html.includes("Which answer is better?")) {
      expect(answers).toBe(2); // so the selector does find them, and the zero below means something
      break;
    }
    expect(html).not.toMatch(NAMES);
    expect(html).not.toMatch(/Thinking about|Thought for|tok\/s/);
    expect(answers).toBe(0);
    await page.waitForTimeout(100);
  }
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(["Two models are answering…", "One model has finished, waiting for the other…"]);

  // Both are in, and still nothing in the text, the labels or the tooltips tells them apart.
  await expect(answer(page, "A")).toContainText(text);
  await expect(answer(page, "B")).toContainText(text);
  const html = await main.innerHTML();
  expect(html).not.toMatch(NAMES);
  expect(html).not.toMatch(/tok\/s|tokens|Thought for|Continue/);
  await expect(question(page)).toHaveCount(0); // first the vote

  await votes(page).getByRole("button", { name: "B is better" }).click();
  await expect(main.getByText("You preferred ponder:latest to fake:latest.")).toBeVisible();
  await expect(answer(page, "B")).toContainText("ponder:latest");
  await expect(answer(page, "B")).toContainText(/Thought for/);
  await expect(answer(page, "B")).toContainText("Your choice");
  await expect(answer(page, "A")).toContainText(/tok\/s/);
  // Not asked for, so not kept.
  expect((await (await api.get("/api/arena/votes")).json()).votes).toEqual([]);

  // Another round, on another question.
  await question(page).fill(say(unique("round two")));
  await question(page).press("Enter");
  await expect(main.getByText("You preferred")).toHaveCount(0);
  await expect(votes(page)).toBeVisible({ timeout: 15_000 });
  expect(await main.innerHTML()).not.toMatch(NAMES);
});

test("the whole round from the keyboard, with the vote kept on this computer", async ({ page, api }) => {
  await openArena(page, ["fake:latest", "seer:latest"], 0);
  await page.getByRole("checkbox", { name: /^Keep my votes/ }).press("Space");
  await expect(page.getByRole("checkbox", { name: /^Keep my votes/ })).toBeChecked();
  await question(page).focus();
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await expect(votes(page)).toBeFocused();
  await page.keyboard.press("1"); // too soon: it may have been meant for a text being typed
  await expect(votes(page)).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press("3");
  await expect(page.locator("p", { hasText: "You found fake:latest and seer:latest equally good." })).toBeVisible(); // not the list of votes, which says it too
  await expect(page.getByText("Vote kept on this computer.")).toBeVisible();

  const { votes: kept } = await (await api.get("/api/arena/votes")).json();
  expect(kept).toHaveLength(1);
  expect(Object.keys(kept[0]).sort()).toEqual(["a", "b", "createdAt", "id", "vote"]);

  await page.getByText("1 vote kept").click();
  await expect(page.getByRole("list", { name: "Votes kept" })).toContainText("equally good");
  await page.getByRole("button", { name: "Delete all votes…" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("1 vote kept")).toHaveCount(0);
});

test("the conversation goes on from the answer that was chosen", async ({ page, api }) => {
  await openArena(page, ["fake:latest", "seer:latest"], 0.99);
  const text = unique("go on");
  await question(page).fill(say(text));
  await question(page).press("Enter");
  await votes(page).getByRole("button", { name: "A is better" }).click();
  await answer(page, "A").getByRole("button", { name: "Continue the chat with seer:latest" }).click();

  await expect(page.getByTestId("assistant-message").last()).toContainText(text);
  await expect(modelPicker(page)).toContainText("seer:latest");
  const { chats } = await (await api.get("/api/chats")).json();
  expect(chats[0].model).toBe("seer:latest");
  await page.getByRole("textbox", { name: "Message" }).fill("and then?");
  await page.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveCount(2);
  await expect(page.getByTestId("assistant-message").last()).toContainText("and then?");
});

test("stopped or failed, a round has no vote, and says what happened", async ({ page }) => {
  await openArena(page, ["slow:latest", "flaky:latest"], 0);
  await question(page).fill("hello");
  await question(page).press("Enter");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("Round stopped.").last()).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Round stopped.");
  await expect(page.getByRole("button", { name: "Ask again, with a new draw" })).toBeFocused();
  await expect(votes(page)).toHaveCount(0);
  await expect(answer(page, "A")).toContainText("slow:latest");

  // The other one fails: the round can't be judged, and its question can be asked again.
  await page.getByRole("button", { name: "Ask again, with a new draw" }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeFocused();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("This round can't be judged: a model didn't answer.", { timeout: 20_000 });
  await expect(answer(page, "B").getByRole("alert")).toContainText("fell over");
  await expect(votes(page)).toHaveCount(0);
});

test("who is in the draw can be chosen, and a round can be skipped", async ({ page }) => {
  await openArena(page, ["fake:latest", "seer:latest", "flaky:latest"]);
  await page.getByRole("checkbox", { name: "flaky:latest" }).uncheck();
  await question(page).fill("hello");
  await page.getByRole("checkbox", { name: "seer:latest" }).uncheck();
  await expect(page.getByText("Choose at least two.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start the round" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "seer:latest" }).check();
  await page.getByRole("button", { name: "Start the round" }).click();
  await page.getByRole("button", { name: "Skip, and show the names" }).click();
  await expect(page.getByText(/^This round was between (fake|seer):latest and (fake|seer):latest\.$/)).toBeVisible();
});

test("side by side stays as it was, one click away, and the palette opens the blind one", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Compare models" }).click();
  await expect(page.getByRole("tab", { name: "Side by side" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "Model A" })).toBeVisible();
  await page.getByRole("tab", { name: "Side by side" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Blind" })).toBeFocused();
  await expect(question(page)).toBeVisible();
  await page.getByRole("button", { name: "Close comparison" }).click();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("blind");
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeVisible();
});

// The answers without an engine: what each model says, and how. Counts the questions.
async function answerWith(page: Page, answers: Record<string, string>) {
  const asked: string[] = [];
  await page.route("**/api/compare", async (route) => {
    const { model } = route.request().postDataJSON();
    asked.push(model);
    const stats = { tokens: 5, tokensPerSecond: 40, promptTokens: 9, loadMs: 0, totalMs: 100, contextUsed: 14 };
    const events = [...(answers[model] ? [{ type: "delta", text: answers[model] }] : []), { type: "done", stats }];
    await route.fulfill({ contentType: "application/x-ndjson", body: events.map((e) => `${JSON.stringify(e)}\n`).join("") });
  });
  return asked;
}
const ask = async (page: Page, text: string) => {
  await question(page).fill(text);
  await question(page).press("Enter");
};
const A = "fake:latest";
const B = "seer:latest";

test("nothing outside the round tells either: the whole page, its title, the console, the notification", async ({ page }) => {
  const consoleText: string[] = [];
  page.on("console", (m) => consoleText.push(m.text()));
  await page.addInitScript(() => {
    const sent: string[] = [];
    class Fake {
      static permission = "granted";
      constructor(title: string, o: NotificationOptions) {
        sent.push(`${title} ${o.body} ${o.tag ?? ""}`);
      }
      close() {}
    }
    Object.assign(window, { Notification: Fake, sent });
    localStorage.setItem("notify", "1");
    document.hasFocus = () => false; // the user is in another app
  });
  await openArena(page, [A, "ponder:latest"], 0);
  consoleText.length = 0;
  await ask(page, "hello");
  // Scripts are left out: the models the page knows of are not a hint about this round.
  const everything = () =>
    page.evaluate(() => {
      const copy = document.documentElement.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("script").forEach((s) => s.remove());
      return document.title + copy.outerHTML;
    });
  while (!(await votes(page).isVisible())) {
    expect(await everything()).not.toMatch(NAMES);
    await page.waitForTimeout(100);
  }
  expect(await everything()).not.toMatch(NAMES);
  const sent = await page.evaluate(() => (window as unknown as { sent: string[] }).sent);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("Both answers are ready");
  expect(sent[0]).not.toMatch(NAMES);
  expect(consoleText.join("\n")).not.toMatch(NAMES);
});

test("two clicks, or a click and a key, are one vote; and one chat", async ({ page, api }) => {
  await api.put("/api/arena/votes", { keep: true });
  await openArena(page, [A, B], 0);
  await answerWith(page, { [A]: "one", [B]: "two" });
  await ask(page, "hello");
  await expect(votes(page)).toBeFocused();
  await page.waitForTimeout(700);
  // In the same instant, before the page is drawn again.
  await votes(page)
    .getByRole("button", { name: "A is better" })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true }));
    });
  await expect(page.getByText("Vote kept on this computer.")).toBeVisible();
  await expect(page.getByText(`You preferred ${A} to ${B}.`).first()).toBeVisible();
  expect((await (await api.get("/api/arena/votes")).json()).votes).toHaveLength(1);

  const before = (await (await api.get("/api/chats")).json()).chats.length;
  await answer(page, "B")
    .getByRole("button", { name: `Continue the chat with ${B}` })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
  await expect(modelPicker(page)).toContainText(B);
  expect((await (await api.get("/api/chats")).json()).chats).toHaveLength(before + 1);
});

test("a vote is said to be kept only if it was", async ({ page, api }) => {
  await openArena(page, [A, B], 0);
  await answerWith(page, { [A]: "one", [B]: "two" });
  const keep = page.getByRole("checkbox", { name: /^Keep my votes/ });
  await ask(page, "hello");
  await votes(page).getByRole("button", { name: "It's a tie" }).click();
  await expect(page.getByText(/equally good/)).toBeVisible();
  // Turned on now, it is for the next votes.
  await keep.click();
  await expect(keep).toBeChecked();
  await expect(page.getByText("Vote kept on this computer.")).toHaveCount(0);
  expect((await (await api.get("/api/arena/votes")).json()).votes).toEqual([]);

  // One that can't be saved says so, and the next round doesn't inherit it. The draft survives "Ask again".
  await page.route("**/api/arena/votes", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, body: "" }) : route.fallback()));
  await question(page).fill("a draft");
  await page.getByRole("button", { name: "Ask again, with a new draw" }).click();
  await votes(page).getByRole("button", { name: "Neither is good" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("This vote couldn't be saved.");
  await expect(page.getByText("Vote kept on this computer.")).toHaveCount(0);
  await expect(question(page)).toHaveValue("a draft");
  await page.unroute("**/api/arena/votes");
  await question(page).press("Enter");
  await votes(page).getByRole("button", { name: "A is better" }).click();
  await expect(page.getByText("Vote kept on this computer.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

  // Deleted, it isn't kept any more, and the keyboard isn't lost.
  await page.getByText("1 vote kept").click();
  await page.getByRole("button", { name: "Delete all votes…" }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Vote kept on this computer.")).toHaveCount(0);
  await expect(keep).toBeFocused();
});

test("after a tie, a very long answer goes on as a chat; a failure to do so is said", async ({ page, api }) => {
  await openArena(page, [A, B], 0);
  const long = `${"A long line of an answer. ".repeat(12_000)}The end.`;
  await answerWith(page, { [A]: "short", [B]: long });
  const text = unique("long one");
  await ask(page, say(text));
  await votes(page).getByRole("button", { name: "It's a tie" }).click();
  await page.route("**/api/arena/continue", (route) => route.abort(), { times: 1 });
  const go = page.getByRole("button", { name: `Continue the chat with ${B}` });
  await go.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("The chat couldn't be created.");
  await go.click();
  await expect(page.getByTestId("assistant-message").last()).toContainText("The end.");
  await expect(modelPicker(page)).toContainText(B);
  await expect(page.getByTestId("chat-title")).toHaveText(text); // named by the model
  const { chats } = await (await api.get("/api/chats")).json();
  const { messages } = await (await api.get(`/api/chats/${chats[0].id}`)).json();
  expect(messages.at(-1).content).toBe(long);
});

test("leaving in the middle ends the round, and coming back starts clean", async ({ page, ollama }) => {
  await openArena(page, ["slow:latest", "ponder:latest"], 0);
  for (const leave of ["tab", "close"] as const) {
    const from = ollama.chats().length;
    await ask(page, "hello");
    await expect.poll(() => ollama.chats().length).toBe(from + 1);
    if (leave === "tab") {
      await page.getByRole("tab", { name: "Side by side" }).click();
      await expect(page.getByRole("region", { name: /^Answer/ })).toHaveCount(0);
      await page.getByRole("tab", { name: "Blind" }).click();
    } else {
      await page.getByRole("button", { name: "Close comparison" }).click();
      await page.getByRole("button", { name: "Compare models" }).click();
    }
    await expect(page.getByRole("heading", { name: "Judge the answer, not the name" })).toBeVisible();
    await expect.poll(() => ollama.chats()[from].aborted).toBe(true);
    await page.waitForTimeout(300);
    expect(ollama.chats().length, "the second model was never asked").toBe(from + 1);
  }
});

test("stopped and asked again at once, the new round has only its own answers", async ({ page }) => {
  await openArena(page, ["slow:latest", A], 0);
  await ask(page, say("the first question"));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await ask(page, say("the second question"));
  await expect(votes(page)).toBeVisible({ timeout: 20_000 });
  for (const side of ["A", "B"] as const) {
    await expect(answer(page, side)).toContainText("the second question");
    await expect(answer(page, side)).not.toContainText("the first question");
  }
});

test("a digit typed with the next question isn't a vote, and an empty answer is said to be one", async ({ page }) => {
  await openArena(page, [A, B], 0);
  await answerWith(page, { [A]: " \n", [B]: "two" });
  await ask(page, "hello");
  await expect(votes(page)).toBeFocused();
  await expect(answer(page, "A")).toContainText("(An empty answer)");
  await page.waitForTimeout(500);
  await page.keyboard.type("is it ", { delay: 60 });
  await page.keyboard.press("1");
  await expect(votes(page)).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press("2");
  await expect(page.getByText(`You preferred ${B} to ${A}.`)).toBeVisible();
});

test("the same model on two engines is told apart, in the draw and in the votes", async ({ page, api }) => {
  await api.put("/api/arena/votes", { keep: true });
  await page.route("**/api/models", async (route) => {
    const data = await (await route.fetch()).json();
    const [first] = data.engines;
    data.engines = [
      { ...first, models: [A] },
      { ...first, id: "other", name: "Other", builtin: false, models: [A] },
    ];
    await route.fulfill({ json: data });
  });
  await page.goto("/");
  await expect(modelPicker(page)).toContainText(A);
  await page.getByRole("button", { name: "Compare models" }).click();
  await page.getByRole("tab", { name: "Blind" }).click();
  await answerWith(page, { [A]: "one" });
  await ask(page, "hello");
  await votes(page).getByRole("button", { name: "It's a tie" }).click();
  const both = new RegExp(`You found (${A} · Ollama and ${A} · Other|${A} · Other and ${A} · Ollama) equally good\\.`);
  await expect(page.getByText(both).first()).toBeVisible();
  await page.getByText("1 vote kept").click();
  await expect(page.getByRole("list", { name: "Votes kept" })).toContainText(both);
});

test("on a phone, a long answer keeps its letter in sight and the vote doesn't cover it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/models", async (route) => {
    const data = await (await route.fetch()).json();
    for (const e of data.engines) e.models = [A, B];
    await route.fulfill({ json: data });
  });
  await page.goto("/");
  await expect(modelPicker(page)).toContainText(A);
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await page.getByRole("button", { name: "Compare models" }).click();
  await page.getByRole("tab", { name: "Blind" }).click();
  await answerWith(page, { [A]: "A paragraph.\n\n".repeat(60), [B]: "Another.\n\n".repeat(60) });
  await ask(page, "hello");
  await expect(votes(page)).toBeVisible();
  for (const side of ["A", "B"] as const) {
    const section = answer(page, side);
    await section.locator("p").nth(30).evaluate((p) => p.scrollIntoView({ block: "center" }));
    await expect(section.getByRole("heading", { name: side, exact: true })).toBeInViewport({ ratio: 1 });
  }
  const last = answer(page, "B").locator("p").last();
  await last.scrollIntoViewIfNeeded();
  const [text, bar] = [await last.boundingBox(), await votes(page).boundingBox()];
  expect(text!.y + text!.height).toBeLessThanOrEqual(bar!.y);
  for (const button of await votes(page).getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24);
});

test("a question over the limit stays in the box, unsent, and the page says the limit", async ({ page }) => {
  await openArena(page, [A, B], 0);
  const asked = await answerWith(page, { [A]: "one", [B]: "two" });
  const long = "x".repeat(20_001);
  for (const box of [question(page), page.getByRole("textbox", { name: "Prompt for both models" })]) {
    if (!(await box.isVisible())) await page.getByRole("tab", { name: "Side by side" }).click();
    await box.fill(long);
    await box.press("Enter");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("This question is too long. The limit is 20,000 characters.");
    await expect(box).toHaveValue(long);
    expect(asked).toEqual([]);
    await box.fill(long.slice(1)); // exactly the limit
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await box.press("Enter");
    await expect.poll(() => asked.length).toBe(2);
    asked.length = 0;
  }
});

test("a long question leaves the answers in sight for the vote, and a short one stays there with them", async ({ page }) => {
  await openArena(page, [A, B], 0);
  await answerWith(page, { [A]: "The first answer.\n\n".repeat(40), [B]: "The second answer.\n\n".repeat(40) });
  await ask(page, "a long question ".repeat(400));
  await expect(votes(page)).toBeFocused();
  for (const side of ["A", "B"] as const) await expect(answer(page, side).locator("p").first()).toBeInViewport({ ratio: 1 });
  await votes(page).getByRole("button", { name: "A is better" }).click();
  await ask(page, "a short question");
  await expect(votes(page)).toBeFocused();
  await expect(page.getByRole("main").getByText("a short question")).toBeInViewport({ ratio: 1 });
  await expect(answer(page, "A").locator("p").first()).toBeInViewport({ ratio: 1 });
});

test("a very long model name keeps a readable width beside the choice", async ({ page }) => {
  const long = "hf.co/a-very-long-publisher-name/An-Extremely-Long-Model-Name-With-Many-Words-Instruct-GGUF:Q4_K_M";
  await page.setViewportSize({ width: 768, height: 1024 });
  await openArena(page, [long, A], 0);
  await answerWith(page, { [long]: "one", [A]: "two" });
  await ask(page, "hello");
  await votes(page).getByRole("button", { name: "A is better" }).click();
  const name = answer(page, "A").getByRole("heading").getByText(long);
  expect((await name.boundingBox())!.width).toBeGreaterThanOrEqual(120);
  await expect(answer(page, "A").getByText("Your choice")).toBeVisible();
});
