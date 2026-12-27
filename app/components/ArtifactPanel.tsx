"use client";

import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { type Artifact, artifactDocument, artifactName, asksElsewhere, previewSandbox } from "@/lib/artifact";
import { saveFile } from "@/lib/card-image";
import { sanitizeSvg } from "@/lib/svg";
import { DownloadIcon, RefreshIcon, XIcon } from "./icons";

export const ARTIFACT_PANEL_ID = "artifact-preview";

// How a code block opens the preview. Null where there is no room for one: its button isn't shown there.
export const ArtifactPreview = createContext<((artifact: Artifact) => void) | null>(null);

// Saves it as a file of its own. A page keeps the policy that refuses requests; a drawing, which other programs open
// too, is left with its shapes only: no scripts, no animations, nothing that points elsewhere.
export function saveArtifact(artifact: Artifact) {
  const [text, type] =
    artifact.kind === "svg"
      ? [new XMLSerializer().serializeToString(sanitizeSvg(artifact.code)), "image/svg+xml"]
      : [artifactDocument(artifact, { preview: false }), "text/html"];
  saveFile(new Blob([text], { type: `${type};charset=utf-8` }), artifactName(artifact));
}

const buttonClass = "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg";

// The page or drawing, running next to the chat: docked beside it on large screens, over it on smaller ones. What it
// can do in there is decided in lib/artifact.ts.
export function ArtifactPanel({ artifact, onClose }: { artifact: Artifact; onClose: () => void }) {
  const [run, setRun] = useState(0); // starts it over
  const closeRef = useRef<HTMLButtonElement>(null);
  const page = useMemo(() => artifactDocument(artifact, { preview: true }), [artifact]);
  const missing = useMemo(() => asksElsewhere(artifact.code), [artifact]);

  useEffect(() => closeRef.current?.focus(), [artifact]);

  return (
    <aside
      id={ARTIFACT_PANEL_ID}
      aria-label="Preview"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-40 flex flex-col border-l border-border bg-panel lg:relative lg:inset-auto lg:z-auto lg:w-[48%] lg:min-w-80 lg:shrink-0"
    >
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Preview</h2>
        <button onClick={() => setRun((n) => n + 1)} aria-label="Start the preview over" title="Start over" className={buttonClass}>
          <RefreshIcon width={16} height={16} />
        </button>
        <button onClick={() => saveArtifact(artifact)} aria-label="Save this file" title="Save as a file" className={buttonClass}>
          <DownloadIcon width={16} height={16} />
        </button>
        <button ref={closeRef} onClick={onClose} aria-label="Close preview" title="Close" className={buttonClass}>
          <XIcon width={16} height={16} />
        </button>
      </div>
      {missing && (
        <p role="note" className="border-b border-border px-4 py-2 text-xs text-muted">
          This asks for something from the internet (a library, a font or a picture), which Loam doesn&apos;t load: parts of it may be missing. Ask the
          model for a single file that needs nothing else.
        </p>
      )}
      {/* White, as a page is unless it says otherwise. */}
      <iframe key={run} title="Preview of the code in the reply" sandbox={previewSandbox(artifact.kind)} srcDoc={page} className="min-h-0 w-full flex-1 bg-white" />
    </aside>
  );
}
