// The text of a PDF, read on this computer by PDF.js. Runs in a worker (lib/pdf-worker.ts), and in Node for its tests.
import { MAX_TEXT_CHARS } from "./attachments";

export type PdfText = { text: string; pages: number; empty: number } | { error: "password" | "no-text" | "too-long" | "broken" };

// `empty` counts the pages with no text in them: scans, pictures, or just blank.
// `readMap` reads one of the tables of characters (public/cmaps) that Chinese, Japanese and Korean PDFs may refer to.
export async function pdfText(data: Uint8Array, readMap: (name: string) => Promise<Uint8Array>): Promise<PdfText> {
  const { getDocument, VerbosityLevel } = await import("unpdf/pdfjs");
  let unread = false;
  const task = getDocument({
    data,
    cMapUrl: "cmaps/",
    useWorkerFetch: false,
    BinaryDataFactory: class {
      async fetch({ kind, filename }: { kind: string; filename: string }) {
        if (kind !== "cMapUrl") throw new Error("Only what the text needs");
        try {
          return await readMap(filename);
        } catch (e) {
          unread = true; // PDF.js would go on without that text, and say nothing
          throw e;
        }
      }
    },
    // Only the text is wanted: no fonts to draw with, nothing to fetch.
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    let length = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      let text = "";
      for (const item of (await page.getTextContent()).items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
      page.cleanup();
      // A character the file gives no meaning to comes out as NUL, which no text file may hold.
      text = text.replace(/\0/g, "").replace(/[ \t]+\n/g, "\n").trim();
      pages.push(text);
      length += text.length + 2;
      if (length > MAX_TEXT_CHARS + 2) return { error: "too-long" };
    }
    if (unread) return { error: "broken" };
    const written = pages.filter(Boolean);
    if (!written.length) return { error: "no-text" };
    return { text: written.join("\n\n"), pages: pages.length, empty: pages.length - written.length };
  } catch (e) {
    return { error: e instanceof Error && e.name === "PasswordException" ? "password" : "broken" };
  } finally {
    await task.destroy().catch(() => {});
  }
}
