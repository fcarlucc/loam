// A page or a drawing in a reply, shown running next to the chat or saved as a file (the "Preview" and "Save"
// buttons of a code block). What a model wrote may do anything a web page can, so it is kept in a box:
//
//   - it runs in a sandboxed frame with an origin of its own (PREVIEW_SANDBOX has no allow-same-origin): no access to
//     the app, its API, its storage or its page, no new windows, no downloads, and it can't take the window elsewhere;
//   - the policy below refuses every request, to the internet as to the app. It comes before anything the model wrote,
//     and a page can only add to it. The app's own policy (next.config.ts) holds in the frame too, and its
//     frame-src 'none' keeps the frame from going to another address.
//
// Nothing here touches the page, so it can be tested on its own.

export type Artifact = { kind: "html" | "svg"; code: string };

// The page or drawing in a code block, or null if it is something else.
export function artifactOf(language: string, code: string): Artifact | null {
  const lang = language.toLowerCase();
  if (!code.trim()) return null;
  if (lang === "html" || lang === "htm") return { kind: "html", code };
  if ((lang === "svg" || lang === "xml" || lang === "") && /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*|<!doctype svg[^>]*>\s*)*<svg[\s>]/i.test(code)) return { kind: "svg", code };
  return null;
}

// Scripts so that a page works, forms so that it hears about the ones it handles itself (sending one is refused below).
export const previewSandbox = (kind: Artifact["kind"]) => (kind === "html" ? "allow-scripts allow-forms" : "");

export function artifactPolicy(kind: Artifact["kind"]) {
  return [
    "default-src 'none'", // connections, frames, workers and anything not named here
    ...(kind === "html" ? ["script-src 'unsafe-inline'"] : []),
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "form-action 'none'",
    "base-uri 'none'",
    "webrtc 'block'", // not covered by the rest; browsers that don't know it ignore it (see PRELUDE)
  ].join("; ");
}

// Runs before the page's own code. Direct connections to other computers (WebRTC) are the one thing browsers may not
// refuse by policy, so what makes them is taken away: enough for any ordinary page, though one made to get around it
// could find it again (SECURITY.md says so). And localStorage throws in the frame: a page that remembers something
// would stop there, so it gets one that lasts as long as the preview.
const PRELUDE = `<script>for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Object.defineProperty(window, name, { value: undefined });
for (const name of ["localStorage", "sessionStorage"]) {
  const items = new Map();
  const store = { getItem: (k) => items.get(String(k)) ?? null, setItem: (k, v) => void items.set(String(k), String(v)), removeItem: (k) => void items.delete(String(k)), clear: () => items.clear(), key: (i) => [...items.keys()][i] ?? null, get length() { return items.size; } };
  Object.defineProperty(window, name, { value: store, configurable: true });
}</script>`;

// The document to show or save. The policy is written first and the model's code after it, as it is: looking for the
// right place inside the code would let the code decide where that is. The code's own <!doctype>, <html> and <head> are
// then read as what they are by the HTML rules (a second one is ignored, its attributes and contents are kept).
export function artifactDocument({ kind, code }: Artifact, { preview }: { preview: boolean }) {
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${artifactPolicy(kind)}"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer">`;
  if (kind === "svg") {
    return `${head}<style>html,body{height:100%;margin:0}body{display:grid;place-items:center}svg{max-width:100%;max-height:100%}</style>${code}`;
  }
  return `${head}<meta name="viewport" content="width=device-width, initial-scale=1">${preview ? PRELUDE : ""}\n${code}`;
}

// Does the page ask for something from elsewhere? It won't get it, and the user is told why parts may be missing.
const ELSEWHERE = [
  /<(?:script|img|iframe|source|video|audio|embed|image|use)\b[^>]*\s(?:src|href|xlink:href)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /<link\b[^>]*\shref\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+(?:url\(\s*)?["']?\s*(?:https?:)?\/\//i,
  /url\(\s*["']?\s*(?:https?:)?\/\//i,
  /\b(?:from|import)\s*\(?\s*["'`]https?:\/\//i,
  /\bfetch\s*\(\s*["'`](?:https?:)?\/\//i,
];
export const asksElsewhere = (code: string) => ELSEWHERE.some((re) => re.test(code));

// A name for the file, from the page's own title if it has one.
export function artifactName({ kind, code }: Artifact) {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(code)?.[1] ?? "";
  const name = title
    .normalize("NFKD")
    .replace(/&[#\w]+;/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${Array.from(name).slice(0, 60).join("") || (kind === "svg" ? "drawing" : "page")}.${kind}`;
}
