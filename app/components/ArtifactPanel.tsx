"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type Artifact, artifactDocument, asksElsewhere, type Framed, isFramed, previewSandbox } from "@/lib/artifact";
import { parseCsv } from "@/lib/csv";
import { saveArtifact } from "./artifact-preview";
import { DownloadIcon, RefreshIcon, XIcon } from "./icons";
import { Markdown } from "./Markdown";

export const ARTIFACT_PANEL_ID = "artifact-preview";

const buttonClass = "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg";

// A page or a drawing, in its frame. What it can do in there is decided in lib/artifact.ts.
function Frame({ artifact }: { artifact: Framed }) {
  const page = useMemo(() => artifactDocument(artifact, { preview: true }), [artifact]);
  const missing = useMemo(() => asksElsewhere(artifact.code), [artifact]);
  return (
    <>
      {missing && (
        <p role="note" className="border-b border-border px-4 py-2 text-xs text-muted">
          This asks for something from the internet (a library, a font or a picture), which Loam doesn&apos;t load: parts of it may be missing. Ask the
          model for a single file that needs nothing else.
        </p>
      )}
      {/* White, as a page is unless it says otherwise. */}
      <iframe title="Preview of the code in the reply" sandbox={previewSandbox(artifact.kind)} srcDoc={page} className="min-h-0 w-full flex-1 bg-white" />
    </>
  );
}

// More than anyone reads here, and few enough for the page to stay quick.
const MAX_ROWS = 1000;
const MAX_COLUMNS = 100;

// The first line names the columns, as in nearly every CSV.
function Table({ code, separator }: { code: string; separator?: string }) {
  const rows = useMemo(() => parseCsv(code, separator), [code, separator]);
  const [names, ...lines] = rows;
  const width = Math.max(...rows.slice(0, MAX_ROWS + 1).map((r) => r.length));
  const columns = Array.from({ length: Math.min(width, MAX_COLUMNS) }, (_, i) => i);
  const cut = lines.length > MAX_ROWS || width > MAX_COLUMNS;
  return (
    <>
      {cut && (
        <p role="note" className="border-b border-border px-4 py-2 text-xs text-muted">
          Showing {Math.min(lines.length, MAX_ROWS)} of {lines.length} rows and {columns.length} of {width} columns. The saved file has them all.
        </p>
      )}
      <div role="region" aria-label="Table" tabIndex={0} className="min-h-0 flex-1 overflow-auto p-4">
        <table className="border-collapse text-sm">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} scope="col" className="whitespace-pre-wrap border border-border bg-surface-2 px-3 py-1.5 text-left font-semibold">
                  {names[c]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.slice(0, MAX_ROWS).map((line, i) => (
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c} className="whitespace-pre-wrap border border-border px-3 py-1.5 align-top">
                    {line[c]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// What a code block holds, next to the chat: docked beside it on large screens, over it on smaller ones.
export function ArtifactPanel({ artifact, onClose }: { artifact: Artifact; onClose: () => void }) {
  const [run, setRun] = useState(0); // starts it over
  const closeRef = useRef<HTMLButtonElement>(null);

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
        {isFramed(artifact) && (
          <button onClick={() => setRun((n) => n + 1)} aria-label="Start the preview over" title="Start over" className={buttonClass}>
            <RefreshIcon width={16} height={16} />
          </button>
        )}
        <button onClick={() => saveArtifact(artifact)} aria-label="Save this file" title="Save as a file" className={buttonClass}>
          <DownloadIcon width={16} height={16} />
        </button>
        <button ref={closeRef} onClick={onClose} aria-label="Close preview" title="Close" className={buttonClass}>
          <XIcon width={16} height={16} />
        </button>
      </div>
      {isFramed(artifact) ? (
        <Frame key={run} artifact={artifact} />
      ) : artifact.kind === "markdown" ? (
        // Written as the replies are, with what they leave out: HTML, and images from elsewhere.
        <div role="region" aria-label="Document" tabIndex={0} className="min-h-0 flex-1 overflow-auto px-5 py-4">
          <Markdown>{artifact.code}</Markdown>
        </div>
      ) : (
        <Table code={artifact.code} separator={artifact.kind === "tsv" ? "\t" : undefined} />
      )}
    </aside>
  );
}
