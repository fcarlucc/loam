// Text must be readable against the darkest or lightest thing it is drawn on. The browser's accessibility test
// (tests/ui/accessibility.spec.ts) can't judge text over a gradient, and here most of it is: so the palette in
// globals.css is checked by the numbers. 4.5 to 1 is WCAG's minimum for text (level AA).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
const dark = css.indexOf(':root[data-theme="dark"]');
const themes = { light: css.slice(css.indexOf(":root"), dark), dark: css.slice(dark, css.indexOf("}", dark)) };

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

for (const [theme, block] of Object.entries(themes)) {
  describe(`the ${theme} theme`, () => {
    const colors = Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    const gradients = [...block.matchAll(/--(?:bg|sidebar)-grad:[^;]*/g)].flatMap((m) => m[0].match(/#[0-9a-f]{6}/g));
    const page = [...gradients, colors.surface, colors["surface-2"]];

    for (const name of ["fg", "fg-muted", "ok", "danger"]) {
      it(`${name} is readable on every background of the page`, () => {
        assert.ok(gradients.length >= 5);
        for (const background of page) assert.ok(contrast(colors[name], background) >= 4.5, `${colors[name]} on ${background}: ${contrast(colors[name], background).toFixed(2)}`);
      });
    }
    it("code is readable in every colour of its highlighting", () => {
      const highlights = Object.entries(colors).filter(([name]) => name.startsWith("hl-"));
      assert.ok(highlights.length >= 7);
      for (const [name, color] of highlights) assert.ok(contrast(color, colors["code-bg"]) >= 4.5, `${name}: ${contrast(color, colors["code-bg"]).toFixed(2)}`);
    });
  });
}
