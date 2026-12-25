// The app runs on Macs and on Linux: what it calls the computer, and which engines it offers, follow the system.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { modelPicker, openApp } from "./helpers";

const systems = [
  { platform: "darwin", name: "Mac", mlx: 1 },
  { platform: "linux", name: "computer", mlx: 0 },
];

for (const { platform, name, mlx } of systems) {
  test(`on ${platform} the app speaks of "this ${name}"${mlx ? " and offers MLX" : ", and MLX isn't offered"}`, async ({ page }) => {
    await page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Test chip", memoryBytes: 32 * 1024 ** 3, platform, arch: platform === "darwin" ? "arm64" : "x64", gpu: null } }));
    await openApp(page);

    await modelPicker(page).click();
    await expect(page.getByText(`For this ${name}: Test chip, 32 GB of memory${platform === "darwin" ? "" : ", no graphics card found"}`, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Engines", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Engines" });
    await expect(dialog.getByRole("button", { name: "llama.cpp", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "MLX", exact: true })).toHaveCount(mlx);
  });
}

// How well a model runs depends on where it fits: the graphics card's own memory where there is one.
const download = (page: Page, label: string) => page.getByRole("button", { name: new RegExp(`^Download ${label},`) });

test("with a graphics card, models are judged against its memory", async ({ page }) => {
  const gpu = { name: "GeForce RTX 4070", memoryBytes: 12 * 1024 ** 3 };
  await page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Test chip", memoryBytes: 32 * 1024 ** 3, platform: "linux", arch: "x64", gpu } }));
  await openApp(page);
  await modelPicker(page).click();
  await expect(page.getByText("For this computer: Test chip, 32 GB of memory, GeForce RTX 4070 with 12 GB", { exact: true })).toBeVisible();
  await expect(download(page, "Llama 3.1 8B")).toContainText("Runs well");
  await expect(download(page, "Qwen 2.5 32B")).toContainText("Runs slowly");
  await expect(download(page, "Llama 3.3 70B")).toContainText("Too big");

  await download(page, "Qwen 2.5 32B").click();
  await expect(page.getByText(/Your graphics card has 12 GB of memory \(the computer 32 GB\) and this model needs about 22 GB while running: it doesn't fit in the graphics card's memory/)).toBeVisible();
});

test("without a graphics card, only small models are said to run well", async ({ page }) => {
  await page.route("**/api/system", (route) => route.fulfill({ json: { chip: null, memoryBytes: 16 * 1024 ** 3, platform: "linux", arch: "x64", gpu: null } }));
  await openApp(page);
  await modelPicker(page).click();
  await expect(page.getByText("For this computer: 16 GB of memory, no graphics card found", { exact: true })).toBeVisible();
  await expect(download(page, "Llama 3.2 3B")).toContainText("Runs well");
  await expect(download(page, "Llama 3.1 8B")).toContainText("Runs slowly");
  await expect(download(page, "Qwen 2.5 14B")).toContainText("Too big");
});

test("an Intel Mac is told its models run on the processor", async ({ page }) => {
  await page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Intel Core i9", memoryBytes: 32 * 1024 ** 3, platform: "darwin", arch: "x64", gpu: null } }));
  await openApp(page);
  await modelPicker(page).click();
  await expect(page.getByText("For this Mac: Intel Core i9, 32 GB of memory, no graphics acceleration on Intel Macs", { exact: true })).toBeVisible();
  await expect(download(page, "Llama 3.2 3B")).toContainText("Runs well");
  await expect(download(page, "Llama 3.1 8B")).toContainText("Runs slowly");
});
