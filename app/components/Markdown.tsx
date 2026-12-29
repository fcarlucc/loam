"use client";

import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Element, ElementContent } from "hast";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import type { Options as KatexOptions } from "rehype-katex";
import remarkGfm from "remark-gfm";
import { type Artifact, artifactOf, isFramed } from "@/lib/artifact";
import { preprocessMath } from "@/lib/math";
import { ArtifactPreview, saveArtifact } from "./artifact-preview";
import { CopyButton } from "./CopyButton";
import { DownloadIcon, PlayIcon } from "./icons";
import { MermaidBlock } from "./Mermaid";

// A formula KaTeX can't read shows as its source (rehype-katex retries with throwOnError: false).
const katexOptions: KatexOptions = {
  // Keeps \href, \includegraphics and the like from loading or linking anything.
  trust: false,
  strict: "ignore",
  errorColor: "var(--fg-muted)",
  maxSize: 50,
};

type Plugins = { remark: Options["remarkPlugins"]; rehype: Options["rehypePlugins"] };
const plain: Plugins = { remark: [remarkGfm], rehype: [rehypeHighlight] };

// KaTeX (its code, its stylesheet and its fonts) loads with the first reply that has math in it, not with
// the app: most replies have none. Until then the formulas show as text.
let withMath: Plugins | null = null;
let loading: Promise<void> | null = null;
const loaded = new Set<() => void>();
function loadMath() {
  loading ??= Promise.all([import("remark-math"), import("rehype-katex"), import("katex/dist/katex.min.css")])
    .then(([{ default: remarkMath }, { default: rehypeKatex }]) => {
      // KaTeX first, so math isn't taken for code to highlight.
      withMath = { remark: [remarkGfm, remarkMath], rehype: [[rehypeKatex, katexOptions], rehypeHighlight] };
      loaded.forEach((notify) => notify());
    })
    .catch(() => {
      loading = null; // try again with the next reply
    });
}
const onMathLoaded = (notify: () => void) => {
  loaded.add(notify);
  return () => loaded.delete(notify);
};
// After preprocessMath every formula is written with dollars; ```math blocks are drawn by KaTeX too.
const HAS_MATH = /\$|^[ \t>]*(?:```|~~~)[ \t]*math\b/m;

// The markdown being shown, for the code blocks to tell whether they are complete yet.
const Source = createContext("");

function toText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(toText).join("");
  return "";
}

function languageOf(code: Element | undefined) {
  const classes = (code?.properties?.className ?? []) as string[];
  return classes.find((c) => c.startsWith("language-"))?.slice(9) ?? "";
}

const FILE: Record<Artifact["kind"], string> = { html: "an HTML", svg: "an SVG", markdown: "a Markdown", csv: "a CSV", tsv: "a TSV" };

const blockButton = "flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted transition-colors hover:text-fg";

function CodeBlock({ node, children }: { node?: Element; children?: ReactNode }) {
  const source = useContext(Source);
  const preview = useContext(ArtifactPreview);
  const code = node?.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
  const text = code ? toText(code).replace(/\n$/, "") : "";
  const language = languageOf(code);
  // A block still streaming in has no closing fence yet: it runs to the end of the reply.
  const end = node?.position?.end.offset;
  const complete = end !== undefined && /\n[ \t>]*(`{3,}|~{3,})[ \t]*$/.test(source.slice(0, end));
  if (language === "mermaid") {
    return (
      <MermaidBlock code={text} complete={complete}>
        {children}
      </MermaidBlock>
    );
  }
  const artifact = preview && complete ? artifactOf(language, text) : null;
  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="font-mono">{language || "text"}</span>
        <div className="flex items-center gap-1">
          {preview && artifact && (
            <>
              <button onClick={() => preview(artifact)} title={isFramed(artifact) ? "Run it next to the chat, kept from the internet and from your chats" : "Show it next to the chat"} className={blockButton}>
                <PlayIcon width={14} height={14} />
                Preview
              </button>
              <button onClick={() => saveArtifact(artifact)} title={`Save as ${FILE[artifact.kind]} file`} className={blockButton}>
                <DownloadIcon width={14} height={14} />
                Save
              </button>
            </>
          )}
          <CopyButton text={text} label="Copy code" />
        </div>
      </div>
      {/* Reachable from the keyboard, so that a long line can be scrolled with the arrows. */}
      <pre tabIndex={0}>{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  a({ href, children }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  // Never load images from model output: a crafted URL could leak the conversation to a remote server.
  // Show a link the user can choose to open instead.
  img({ src, alt }) {
    if (typeof src !== "string" || !src) return alt ? <span>{alt}</span> : null;
    return (
      <a href={src} target="_blank" rel="noopener noreferrer">
        {alt || "Image"} (image link)
      </a>
    );
  },
  table({ children }) {
    return (
      <div className="table-wrap" tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
};

// While a reply streams, its text is drawn at most every LIVE_MS: each draw redraws every formula of the reply.
// Measured on the production build with a reply of 66 formulas at 100 tokens/s: 10.5 ms of main thread a token
// without this (the page busy 85% of the time), 5.7 ms with it; plain text 3.3 and 1.7 ms. At 20 tokens/s
// nothing changes (about 18 ms a token): a token every 50 ms is drawn anyway. The last text always shows once
// the stream ends.
const LIVE_MS = 50;

function useThrottled(value: string, live: boolean) {
  const [shown, setShown] = useState(value);
  const drawnAt = useRef(0);
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(
      () => {
        drawnAt.current = Date.now();
        setShown(value);
      },
      Math.max(0, drawnAt.current + LIVE_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [value, live]);
  return live ? shown : value;
}

// Memoized so earlier messages don't re-parse on every streamed token. `live`: the reply is still streaming.
export const Markdown = memo(function Markdown({ children, live = false }: { children: string; live?: boolean }) {
  const shown = useThrottled(children, live);
  const math = useSyncExternalStore(onMathLoaded, () => withMath, () => null);
  const source = useMemo(() => preprocessMath(shown), [shown]);
  const needsMath = HAS_MATH.test(source);
  useEffect(() => {
    if (needsMath && !math) loadMath();
  }, [needsMath, math]);
  const plugins = math && needsMath ? math : plain;
  // Parsed again only when the text shown changes: a token that arrives between two draws costs nothing.
  const content = useMemo(
    () => (
      <Source.Provider value={source}>
        <ReactMarkdown remarkPlugins={plugins.remark} rehypePlugins={plugins.rehype} components={components}>
          {source}
        </ReactMarkdown>
      </Source.Provider>
    ),
    [source, plugins],
  );
  return <div className="prose-chat">{content}</div>;
});
