// The text taken out of a PDF (lib/pdf-text.ts), with the library the page uses. The worker around it is in the UI tests.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { readFile } from "node:fs/promises";
import { japanesePdf, pdf } from "./helpers/pdf.mjs";

// The app's imports don't name the extension.
registerHooks({ resolve: (specifier, context, next) => next(specifier === "./attachments" ? "./attachments.ts" : specifier, context) });
const { pdfText } = await import("../../lib/pdf-text.ts");
const readMap = async (name) => new Uint8Array(await readFile(new URL(`../../public/cmaps/${name}`, import.meta.url)));
const textOf = (bytes) => pdfText(new Uint8Array(bytes), readMap);
const read = (...args) => textOf(pdf(...args));

it("reads every page, line by line", async () => {
  assert.deepEqual(await read(["First line\nSecond (line)", "Caf\xe9"]), { text: "First line\nSecond (line)\n\nCaf\xe9", pages: 2, empty: 0 });
});
it("reads Japanese that refers to a table of characters, and never loses it in silence", async () => {
  assert.deepEqual(await textOf(japanesePdf("Invoice 2026")), { text: "Invoice 2026\n日本語", pages: 1, empty: 0 });
  assert.deepEqual(await textOf(japanesePdf()), { text: "日本語", pages: 1, empty: 0 });
  const missing = () => Promise.reject(new Error("no such file"));
  assert.deepEqual(await pdfText(new Uint8Array(japanesePdf("Invoice 2026")), missing), { error: "broken" });
});
it("counts the pages with nothing written on them", async () => {
  assert.deepEqual(await read(["Text", null, null]), { text: "Text", pages: 3, empty: 2 });
});
it("says why there is no text", async () => {
  assert.deepEqual(await read([null]), { error: "no-text" });
  assert.deepEqual(await read(["Secret"], { encrypted: true }), { error: "password" });
  assert.deepEqual(await textOf(new TextEncoder().encode("not a PDF at all")), { error: "broken" });
  assert.deepEqual(await textOf([]), { error: "broken" });
  assert.deepEqual(await read(Array.from({ length: 50 }, () => Array.from({ length: 50 }, () => "x".repeat(85)).join("\n"))), { error: "too-long" });
});
it("a file cut short gives what can be read, or an error, never a crash", async () => {
  const whole = pdf(["One", "Two"]);
  for (const part of [0.2, 0.5, 0.9]) {
    const result = await textOf(whole.subarray(0, whole.length * part));
    assert.ok("error" in result || typeof result.text === "string");
  }
});
