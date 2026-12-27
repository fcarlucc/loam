import { MAX_TEXT_CHARS } from "./attachments";
import type { PdfText } from "./pdf-text";

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

const REASONS = {
  password: "it is protected by a password",
  "no-text": "there is no text in it, only pictures: it is probably a scan",
  "too-long": `its text is over ${MAX_TEXT_CHARS / 1000}K characters, the most a file may have`,
  broken: "couldn't read this PDF",
};

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

// The text of a PDF, and what to tell the user about it: why there is none, or what is missing from it. A worker of its
// own for each file, ended as soon as it has answered: whatever a broken file does to it goes with it.
export async function readPdf(file: File): Promise<{ text?: string; note?: string }> {
  if (file.size > MAX_PDF_BYTES) return { note: `PDFs may have up to ${MAX_PDF_BYTES / 1024 / 1024} MB` };
  const data = new Uint8Array(await file.arrayBuffer());
  const worker = new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await new Promise<PdfText | null>((resolve) => {
      timer = setTimeout(() => resolve(null), TIMEOUT_MS);
      worker.onmessage = (e: MessageEvent<PdfText>) => resolve(e.data);
      worker.onerror = () => resolve({ error: "broken" });
      worker.postMessage(data, [data.buffer]);
    });
    if (!result) return { note: "this PDF takes too long to read" };
    if ("error" in result) return { note: REASONS[result.error] };
    if (!result.empty) return { text: result.text };
    return { text: result.text, note: `${result.empty} of its ${result.pages} pages ${result.empty === 1 ? "has" : "have"} no text, so the model won't know what is on ${result.empty === 1 ? "it" : "them"}` };
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
