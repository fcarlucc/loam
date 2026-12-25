import { FIT_LABEL, type Fit } from "@/lib/catalog";

const tone: Record<Fit, string> = {
  good: "text-ok",
  tight: "text-danger",
  slow: "text-danger",
  "too-big": "text-danger line-through decoration-1",
};

// How well a model fits this computer's memory, or its graphics card's (see fitFor).
export function FitBadge({ fit }: { fit: Fit }) {
  return (
    <span title="An estimate from the model's size, not a measurement" className={`shrink-0 text-[11px] font-medium ${tone[fit]}`}>
      {FIT_LABEL[fit]}
    </span>
  );
}
