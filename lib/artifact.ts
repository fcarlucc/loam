// What a code block of a reply can be shown as, next to the chat, or saved as a file (its "Preview" and "Save" buttons).
// Markdown and tables are text: the app shows them itself, as it does replies, and nothing in them runs. The rest of this
// file is for pages and drawings. What a model wrote may do anything a web page can, so it is kept in a box:
//
//   - it runs in a sandboxed frame with an origin of its own (PREVIEW_SANDBOX has no allow-same-origin): no access to
//     the app, its API, its storage or its page, no new windows, no downloads, and it can't take the window elsewhere;
//   - the policy below refuses every request, to the internet as to the app. It comes before anything the model wrote,
//     and a page can only add to it. The app's own policy (next.config.ts) holds in the frame too, and its
//     frame-src 'none' keeps the frame from going to another address.
//
// Nothing here touches the page, so it can be tested on its own.

export type Framed = { kind: "html" | "svg"; code: string };
export type Artifact = Framed | { kind: "markdown" | "csv" | "tsv"; code: string };

export const isFramed = (artifact: Artifact): artifact is Framed => artifact.kind === "html" || artifact.kind === "svg";

// Past what may come before a drawing: spaces, the XML declaration, comments, a doctype. Step by step, since a single
// expression for all of it takes forever on a long list of comments with no drawing after.
function startsWithSvg(code: string) {
  let at = 0;
  for (;;) {
    while (/\s/.test(code.charAt(at))) at++;
    const comment = code.startsWith("<!--", at);
    if (!comment && !/^<(?:\?xml|!doctype svg)/i.test(code.slice(at, at + 13))) return /^<svg[\s>]/i.test(code.slice(at, at + 5));
    const end = comment ? code.indexOf("-->", at + 4) : code.indexOf(">", at);
    if (end < 0) return false;
    at = end + (comment ? 3 : 1);
  }
}

// What a code block holds, or null if it is nothing that can be shown.
export function artifactOf(language: string, code: string): Artifact | null {
  const lang = language.toLowerCase();
  if (!code.trim()) return null;
  if (lang === "markdown" || lang === "md") return { kind: "markdown", code };
  if (lang === "csv" || lang === "tsv") return { kind: lang, code };
  if (lang === "html" || lang === "htm") return { kind: "html", code };
  if ((lang === "svg" || lang === "xml" || lang === "") && startsWithSvg(code)) return { kind: "svg", code };
  return null;
}

// Scripts so that a page works, forms so that it hears about the ones it handles itself (sending one is refused below).
export const previewSandbox = (kind: Framed["kind"]) => (kind === "html" ? "allow-scripts allow-forms" : "");

export function artifactPolicy(kind: Framed["kind"]) {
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
// A link has nowhere to go: followed, it would leave the frame empty. One to a place in the page scrolls there.
addEventListener("click", (e) => {
  const link = e.composedPath().find((el) => el.localName === "a" && el.hasAttribute("href"));
  const href = link && link.getAttribute("href").trim();
  if (!link || e.defaultPrevented || /^javascript:/i.test(href)) return;
  e.preventDefault();
  if (href[0] !== "#") return;
  let name = href.slice(1);
  try { name = decodeURIComponent(name); } catch {}
  const target = name ? document.getElementById(name) || document.getElementsByName(name)[0] : document.documentElement;
  location.hash = href; // for a page that shows its parts by address
  if (target) target.scrollIntoView();
});
// Neither has a form: the policy refuses to send it, and the browser would empty the frame. What the page itself does with
// it goes on, and so does closing a dialog.
addEventListener("submit", (e) => {
  const method = (e.submitter && e.submitter.getAttribute("formmethod")) || e.target.getAttribute("method") || "";
  if (method.toLowerCase() !== "dialog") e.preventDefault();
});
HTMLFormElement.prototype.submit = () => {};
for (const name of ["localStorage", "sessionStorage"]) {
  const items = new Map();
  const store = { getItem: (k) => items.get(String(k)) ?? null, setItem: (k, v) => void items.set(String(k), String(v)), removeItem: (k) => void items.delete(String(k)), clear: () => items.clear(), key: (i) => [...items.keys()][i] ?? null, get length() { return items.size; } };
  Object.defineProperty(window, name, { value: store, configurable: true });
}</script>`;

// A policy doesn't cover the connections a page opens ahead of time (<link rel="preconnect">). Nothing a <link> points to
// would load anyway, so in a preview they are left out, unless what they hold is in them.
const withoutLinks = (code: string) => code.replace(/<link(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">]){0,5000}>/gi, (tag) => (/\shref\s*=\s*["']?\s*data:/i.test(tag) && !/\srel\s*=\s*["']?[^"'>]*(?:pre|&)/i.test(tag) ? tag : ""));

// The document to show or save. The policy is written first and the model's code after it, as it is but for those links:
// looking for the right place inside the code would let the code decide where that is. The code's own <!doctype>, <html>
// and <head> are then read as what they are by the HTML rules (a second one is ignored, its attributes and contents are
// kept).
export function artifactDocument({ kind, code }: Framed, { preview }: { preview: boolean }) {
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${artifactPolicy(kind)}"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer">`;
  if (kind === "svg") {
    return `${head}<style>html,body{height:100%;margin:0}body{display:grid;place-items:center}svg{max-width:100%;max-height:100%}${preview ? "a{pointer-events:none}" : ""}</style>${preview ? withoutLinks(code) : code}`;
  }
  return `${head}<meta name="viewport" content="width=device-width, initial-scale=1">${preview ? `${PRELUDE}\n${withoutLinks(code)}` : `\n${code}`}`;
}

// Does the page ask for something from elsewhere? It won't get it, and the user is told why parts may be missing.
const ELSEWHERE = [
  /<(?:script|img|iframe|source|video|audio|embed|image|use)\b[^<>]*\s(?:src|href|xlink:href)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /<link\b[^<>]*\shref\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+(?:url\(\s*)?["']?\s*(?:https?:)?\/\//i,
  /url\(\s*["']?\s*(?:https?:)?\/\//i,
  /\b(?:from|import)\s*\(?\s*["'`]https?:\/\//i,
  /\bfetch\s*\(\s*["'`](?:https?:)?\/\//i,
];
export const asksElsewhere = (code: string) => ELSEWHERE.some((re) => re.test(code));

const UNNAMED = { html: "page", svg: "drawing", markdown: "document", csv: "table", tsv: "table" };

// A name for the file, from the title of the page or the document if it has one.
export function artifactName({ kind, code }: Artifact) {
  const written = kind === "markdown" ? /^#[ \t]+(.+)$/m : kind === "html" || kind === "svg" ? /<title[^>]*>([^<]*)<\/title>/i : null;
  const title = written?.exec(code)?.[1] ?? "";
  const name = title
    .normalize("NFKD")
    .replace(/&[#\w]+;/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `${Array.from(name).slice(0, 60).join("") || UNNAMED[kind]}.${kind === "markdown" ? "md" : kind}`;
}
