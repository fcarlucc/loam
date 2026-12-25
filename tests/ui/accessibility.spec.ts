// Every screen, in both themes and on a narrow window, through axe (WCAG 2.1 A and AA, and its best practices),
// and nothing wider than the window. Text over a gradient is beyond axe: see tests/unit/contrast.test.mjs.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openApp, replies, seedChat, unique } from "./helpers";

const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
type Violation = { id: string; help: string; nodes: { target: string[] }[] };

async function expectAccessible(page: Page, screen: string) {
  await page.waitForTimeout(300); // panels fade in, and a colour halfway there has no meaning
  await page.evaluate(axe);
  const violations = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run(o: object): Promise<{ violations: Violation[] }> } };
    return (await axe.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] })).violations;
  });
  const found = violations.map((v) => `${v.id} (${v.help}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect.soft(found, screen).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${screen}: wider than the window by`).toBeLessThanOrEqual(0);
}

for (const { name, colorScheme, width } of [
  { name: "light", colorScheme: "light", width: 1280 },
  { name: "dark", colorScheme: "dark", width: 1280 },
  { name: "narrow", colorScheme: "light", width: 360 },
] as const) {
  test(`every screen is accessible: ${name}`, async ({ page, api }) => {
    test.setTimeout(90_000);
    const title = unique("accessible");
    await seedChat(api, [`${title}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\`\`\`ts\nconst n: number = 1; // a comment that is long enough to go past the edge of a narrow window\n\`\`\``]);
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    const click = async (label: string | RegExp) => {
      if (width < 768) await page.getByRole("button", { name: "Open sidebar" }).click();
      await page.getByRole("button", { name: label }).first().click();
    };
    const dialog = async (label: string) => {
      await click(label);
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectAccessible(page, label);
      await page.keyboard.press("Escape");
    };

    await openApp(page);
    await expectAccessible(page, "new chat");
    await page.getByTitle("Choose model").click();
    await expectAccessible(page, "model picker");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page, "command palette");
    await page.keyboard.press("Escape");
    await click(new RegExp(title));
    await expect(replies(page).first()).toBeVisible();
    await expectAccessible(page, "chat");
    await click("Compare models");
    await expectAccessible(page, "compare");
    await page.getByRole("tab", { name: "Blind" }).click();
    await expectAccessible(page, "blind comparison");
    // Two that take their time, to have the wait to look at.
    for (const box of await page.getByRole("group", { name: "In the draw" }).getByRole("checkbox").all()) await box.uncheck();
    for (const name of ["slow:latest", "ponder:latest"]) await page.getByRole("checkbox", { name }).check();
    await page.getByRole("textbox", { name: "Question for the blind comparison" }).fill("hello");
    await page.getByRole("textbox", { name: "Question for the blind comparison" }).press("Enter");
    await expect(page.getByTestId("arena-progress")).toHaveText("Two models are answering…");
    await expectAccessible(page, "blind comparison: waiting");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expectAccessible(page, "blind comparison: over");
    // Two quick ones, for the vote and what it reveals.
    await page.getByRole("tab", { name: "Side by side" }).click();
    await page.getByRole("tab", { name: "Blind" }).click();
    for (const box of await page.getByRole("group", { name: "In the draw" }).getByRole("checkbox").all()) await box.uncheck();
    for (const name of ["fake:latest", "seer:latest"]) await page.getByRole("checkbox", { name }).check();
    await page.getByRole("textbox", { name: "Question for the blind comparison" }).fill("hello");
    await page.getByRole("textbox", { name: "Question for the blind comparison" }).press("Enter");
    await expect(page.getByRole("group", { name: "Which answer is better?" })).toBeVisible();
    await expectAccessible(page, "blind comparison: vote");
    await page.getByRole("button", { name: "A is better" }).click();
    await expectAccessible(page, "blind comparison: revealed");
    await click("Usage & benchmark");
    await expect(page.getByRole("group", { name: /^Replies per day/ })).toBeVisible();
    await expectAccessible(page, "usage");
    await page.getByRole("tab", { name: /^Benchmark/ }).click();
    await expectAccessible(page, "benchmark");
    await page.getByRole("tab", { name: /^History/ }).click();
    await expectAccessible(page, "history");
    await dialog("Models & memory");
    await dialog("Engines");
  });
}

test("the chart is one stop for the keyboard, and the arrows read it", async ({ page, api }) => {
  await seedChat(api, [unique("today")]);
  await openApp(page);
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  const chart = page.getByRole("group", { name: /^Replies per day/ });
  await chart.press("End");
  await expect(chart.getByRole("status")).toHaveText(/ · \d+ repl(y|ies)/);
  const today = await chart.getByRole("status").textContent();
  await chart.press("ArrowLeft");
  await expect(chart.getByRole("status")).not.toHaveText(today!);
  await expect(chart.locator("[tabindex]")).toHaveCount(0);
});
