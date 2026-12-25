// The app runs on Macs and on Linux: what it calls the computer, and which engines it offers, follow the system.
import { expect, test } from "./fixtures";
import { modelPicker, openApp } from "./helpers";

const systems = [
  { platform: "darwin", name: "Mac", mlx: 1 },
  { platform: "linux", name: "computer", mlx: 0 },
];

for (const { platform, name, mlx } of systems) {
  test(`on ${platform} the app speaks of "this ${name}"${mlx ? " and offers MLX" : ", and MLX isn't offered"}`, async ({ page }) => {
    await page.route("**/api/system", (route) => route.fulfill({ json: { chip: "Test chip", memoryBytes: 32 * 1024 ** 3, platform } }));
    await openApp(page);

    await modelPicker(page).click();
    await expect(page.getByText(`For this ${name}: Test chip, 32 GB of memory`)).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Engines", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Engines" });
    await expect(dialog.getByRole("button", { name: "llama.cpp", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "MLX", exact: true })).toHaveCount(mlx);
  });
}
