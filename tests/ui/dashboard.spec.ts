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
  await expect(panel(page).getByRole("table", { name: "Latest benchmark run of each model" }).getByRole("row")).toHaveCount(2);

  // A second run of the same model: the benchmark tab keeps the latest, History has both.
  await runButton(page).click();
  await expect(tab(page, "History")).toContainText("2");
  await expect(panel(page).getByRole("table").getByRole("row")).toHaveCount(2);
  await panel(page).getByRole("button", { name: "All 2 runs are in History" }).click();
  await expect(tab(page, "History")).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByRole("table", { name: "Benchmark results" }).getByRole("row")).toHaveCount(3);

  await panel(page).getByRole("button", { name: "Clear results" }).click();
  await expect(panel(page)).toContainText("No runs yet");
});
