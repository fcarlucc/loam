import { type Capability, type CatalogModel, type Fit, fitFor, type GoodFor, type ModelMemory } from "./catalog.ts";
import type { BenchmarkResult } from "./types";

// What the Discover screen lists, and in which order.
export const SIZES = [
  { id: "small", label: "Up to 5 GB", fits: (gb: number) => gb <= 5 },
  { id: "medium", label: "5 to 15 GB", fits: (gb: number) => gb > 5 && gb <= 15 },
  { id: "large", label: "Over 15 GB", fits: (gb: number) => gb > 15 },
] as const;
export type SizeId = (typeof SIZES)[number]["id"];
export type Filters = { use: GoodFor | ""; size: SizeId | ""; can: Capability | "" };
export const NO_FILTERS: Filters = { use: "", size: "", can: "" };

const ORDER: Record<Fit, number> = { good: 0, tight: 1, slow: 2, "too-big": 3 };

// The models every filter lets through: those that fit best first and, among equals, the largest first, which
// is usually the most capable one. Without the computer's memory there is no fit to tell: smallest first.
export function discover(catalog: CatalogModel[], memory: ModelMemory | null, filters: Filters): (CatalogModel & { fit: Fit | null })[] {
  const size = SIZES.find((s) => s.id === filters.size);
  return catalog
    .filter((m) => (!filters.use || m.goodFor.includes(filters.use)) && (!filters.can || m.capabilities.includes(filters.can)) && (!size || size.fits(m.sizeGb)))
    .map((m) => ({ ...m, fit: memory && fitFor(m.sizeGb, memory) }))
    .sort((a, b) => (a.fit && b.fit ? ORDER[a.fit] - ORDER[b.fit] || b.sizeGb - a.sizeGb : a.sizeGb - b.sizeGb));
}

// The latest benchmark of a model on one engine: a figure measured on this computer, never mixed with estimates.
export const measured = (results: BenchmarkResult[], engine: string, model: string) =>
  results.filter((r) => r.engine === engine && r.model === model).reduce<BenchmarkResult | null>((a, b) => (a && a.createdAt >= b.createdAt ? a : b), null);
