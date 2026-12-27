import { createContext } from "react";
import { type Artifact, artifactDocument, artifactName } from "@/lib/artifact";
import { saveFile } from "@/lib/card-image";
import { sanitizeSvg } from "@/lib/svg";

// How a code block opens the preview. Null where there is no room for one: its button isn't shown there.
export const ArtifactPreview = createContext<((artifact: Artifact) => void) | null>(null);

// The file, and what it is said to be. A page keeps the policy that refuses requests; a drawing, which other programs
// open too, is left with its shapes only: no scripts, no animations, nothing that points elsewhere. Text stays as it is.
function fileOf(artifact: Artifact): [text: string, type: string] {
  switch (artifact.kind) {
    case "html":
      return [artifactDocument(artifact, { preview: false }), "text/html"];
    case "svg":
      return [new XMLSerializer().serializeToString(sanitizeSvg(artifact.code)), "image/svg+xml"];
    case "markdown":
      return [`${artifact.code}\n`, "text/markdown"];
    case "csv":
      return [`${artifact.code}\n`, "text/csv"];
    case "tsv":
      return [`${artifact.code}\n`, "text/tab-separated-values"];
  }
}

export function saveArtifact(artifact: Artifact) {
  const [text, type] = fileOf(artifact);
  saveFile(new Blob([text], { type: `${type};charset=utf-8` }), artifactName(artifact));
}
