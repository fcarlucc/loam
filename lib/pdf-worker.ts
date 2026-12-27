// Reads one PDF away from the page, which stays usable meanwhile and can give up on it (see lib/pdf.ts).
import { pdfText } from "./pdf-text";

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<Uint8Array>) => void) | null; postMessage(message: unknown): void };
// PDF.js, loaded in a worker, takes it for its own: it would listen to the page's messages and answer them. It knows a
// worker by this function, so it isn't to find it.
const answer = scope.postMessage.bind(scope);
scope.postMessage = undefined as never;
// Served by the app itself, from public/cmaps.
async function readMap(name: string) {
  const res = await fetch(new URL(`/cmaps/${encodeURIComponent(name)}`, globalThis.location.origin));
  if (!res.ok) throw new Error(`No ${name}`);
  return new Uint8Array(await res.arrayBuffer());
}
scope.onmessage = (e) => void pdfText(e.data, readMap).then(answer);
