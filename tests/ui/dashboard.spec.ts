// Usage & benchmark: three tabs, so the benchmark is on screen without scrolling, one command away.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openApp } from "./helpers";

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
const panel = (page: Page) => page.getByRole("tabpanel");
const runButton = (page: Page) => page.getByRole("button", { name: "Run benchmark" });

async function openDashboard(page: Page) {
  await openApp(page);
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await expect(page.getByRole("heading", { name: "Usage & benchmark" })).toBeVisible();
}

test("the tabs keep usage and benchmark apart, and work from the keyboard", async ({ page, api }) => {
  await api.json("/api/benchmark", { method: "DELETE" });
  await openDashboard(page);

  // It opens on the overview; the other two are one click, or one arrow, away.
  await expect(tab(page, "Overview")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByRole("heading", { name: "Usage" })).toBeVisible();
  await expect(runButton(page)).toHaveCount(0);

  await tab(page, "Overview").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Benchmark")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "Benchmark")).toBeFocused();
  await expect(runButton(page)).toBeInViewport();
  await page.keyboard.press("End");
  await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight"); // around the end
  await expect(tab(page, "Overview")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true");

  // Nothing run yet: History says so, and leads to the benchmark.
  await expect(panel(page)).toContainText("No runs yet");
  await panel(page).getByRole("button", { name: "Go to Benchmark" }).click();
  await expect(tab(page, "Benchmark")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page)).toContainText("No benchmark run yet");

  // The tab is found as it was left.
  await page.getByRole("button", { name: "Close usage and benchmark" }).click();
  await page.getByRole("button", { name: "Usage & benchmark" }).click();
  await expect(tab(page, "Benchmark")).toHaveAttribute("aria-selected", "true");
});

test("the command palette opens the benchmark directly, and a run shows up in both tabs", async ({ page, api }) => {
  await api.json("/api/benchmark", { method: "DELETE" });
  await openApp(page);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command", exact: true }).fill("benchmark");
  await page.getByRole("option", { name: /Run a benchmark/ }).click();
  await expect(tab(page, "Benchmark")).toHaveAttribute("aria-selected", "true");
  await expect(runButton(page)).toBeInViewport();

  await panel(page).getByRole("checkbox", { name: "fake:latest" }).check();
  await runButton(page).click();
  await expect(panel(page).getByRole("figure")).toContainText("fake:latest");
  await expect(panel(page)).not.toContainText("No benchmark run yet");
  await expect(panel(page).getByRole("table", { name: "Latest benchmark of each model" }).getByRole("row")).toHaveCount(2);

  // A second run of the same model: the benchmark tab keeps the latest, History has both.
  await runButton(page).click();
  await expect(tab(page, "History")).toContainText("2");
  await expect(panel(page).getByRole("table").getByRole("row")).toHaveCount(2);
  await panel(page).getByRole("button", { name: "All 2 results are in History" }).click();
  await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByRole("table", { name: "Benchmark results" }).getByRole("row")).toHaveCount(3);

  await panel(page).getByRole("button", { name: "Clear results" }).click();
  await expect(panel(page)).toContainText("No runs yet");
});

test("a standard benchmark says how far it is, then shows the middle value and the range", async ({ page, api }) => {
  await api.json("/api/benchmark", { method: "DELETE" });
  await openDashboard(page);
  await tab(page, "Benchmark").click();
  await expect(page.getByRole("radio", { name: /^Quick/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Extended/ }).check();
  await panel(page).getByRole("checkbox", { name: "fake:latest" }).uncheck();
  await panel(page).getByRole("checkbox", { name: "ponder:latest" }).check();
  await runButton(page).click();
  await expect(panel(page)).toContainText("ponder:latest: run 1 of 8, short prompt");
  await expect(page.getByRole("progressbar", { name: "Benchmark progress" })).toHaveAttribute("aria-valuetext", /run \d of 8/);
  await expect(page.getByRole("radio", { name: /^Quick/ })).toBeDisabled();

  // Stopped: nothing is kept.
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(runButton(page)).toBeVisible();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await expect(panel(page)).toContainText("No benchmark run yet");

  await panel(page).getByRole("checkbox", { name: "ponder:latest" }).uncheck();
  await panel(page).getByRole("checkbox", { name: "fake:latest" }).check();
  await runButton(page).click();
  const table = panel(page).getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["When", "Model", "Mode", "Generation", "Reading", "Long reading", "First token", "Load", "Total"]);
  await expect(table.getByRole("row").nth(1)).toContainText("Extended");
  await expect(table.getByRole("row").nth(1)).toContainText("50 tok/s50 to 50");
  await expect(panel(page).getByRole("figure")).toContainText("The thin line goes from the slowest to the fastest");
  await expect(panel(page)).not.toContainText("changed a lot");
  // Nothing sticks out on a narrow phone: the table scrolls in its own box.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await api.json("/api/benchmark", { method: "DELETE" });
});

test("a model that fails is named, and the next one is measured all the same", async ({ page, api }) => {
  await api.json("/api/benchmark", { method: "DELETE" });
  await openDashboard(page);
  await tab(page, "Benchmark").click();
  for (const box of await panel(page).getByRole("checkbox", { checked: true }).all()) await box.uncheck();
  await panel(page).getByRole("checkbox", { name: "flaky:latest" }).check();
  await panel(page).getByRole("checkbox", { name: "fake:latest" }).check();
  await runButton(page).click();
  await expect(page.getByRole("tabpanel").getByRole("alert")).toHaveText("flaky:latest: the fake model fell over");
  await expect(panel(page).getByRole("figure")).toContainText("fake:latest");
  await api.json("/api/benchmark", { method: "DELETE" });
});

test("runs far apart are said to be unsteady, and a result from before the modes still shows", async ({ page }) => {
  const spread = (median: number, min: number, max: number) => ({ median, min, max, count: 5 });
  const base = { engine: "ollama", createdAt: Date.now(), cold: false, tokens: 200, loadMs: 0, totalMs: 5000 };
  const run = { kind: "short", number: 100, tokens: 200, promptTokens: 30, tokensPerSecond: 40, promptPerSecond: null, firstTokenMs: null, loadMs: null, totalMs: 5000 };
  const details = {
    mode: "standard", planned: { short: 5, long: 0 }, runs: [run, run, run, run], failed: 1,
    generation: spread(40, 30, 44), reading: null, firstToken: null, longGeneration: null, longReading: null, loadMs: null,
  };
  await page.route("**/api/benchmark", (route) =>
    route.fulfill({
      json: {
        prompt: "x",
        protocol: 2,
        results: [
          { ...base, id: 2, model: "busy:latest", tokensPerSecond: 40, promptPerSecond: 0, protocol: 2, details },
          { ...base, id: 1, model: "old:latest", tokensPerSecond: 20, promptPerSecond: 90, protocol: 1, details: null },
        ],
      },
    }),
  );
  await openDashboard(page);
  await tab(page, "Benchmark").click();
  await expect(panel(page).getByRole("figure")).toContainText("busy:latest: the speed changed a lot");
  await expect(panel(page).getByRole("figure")).not.toContainText("old:latest: the speed");
  const cells = (name: string) => panel(page).getByRole("row", { name: new RegExp(name) }).getByRole("cell");
  await expect(cells("busy:latest")).toHaveText([/./, "busy:latest", "Standard, 4 of 5 runs", /^40 tok\/s/, "—", "—", "—", "5.0 s"]);
  await expect(cells("old:latest")).toHaveText([/./, "old:latest", "Quick", "20 tok/s", /^90 tok\/s \*$/, "—", "—", "5.0 s"]);
});
