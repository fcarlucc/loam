import { FIT_LABEL, type Fit } from "@/lib/catalog";

const tone: Record<Fit, string> = {
  good: "text-ok",
  tight: "text-danger",
  slow: "text-danger",
  "too-big": "text-danger line-through decoration-1",
};

// How well a model should run on this computer (see fitFor), or did when it was measured here.
export function FitBadge({ fit, measured = false }: { fit: Fit; measured?: boolean }) {
  return (
    <span title={measured ? "From the speed you measured here" : "An estimate from the model's size and this computer, not a measurement"} className={`shrink-0 text-[11px] font-medium ${tone[fit]}`}>
      {FIT_LABEL[fit]}
    </span>
  );
}
