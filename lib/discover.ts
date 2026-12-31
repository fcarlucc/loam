import { CATALOG, type Capability, type CatalogModel, catalogFor, type Fit, fitFor, type GoodFor, type ModelMemory, SLOW_TOKENS_PER_SECOND } from "./catalog.ts";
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
// `speeds` are those measured here, by model: whether a model is slow is then known, not estimated (`judged`).
// How much memory it takes is still an estimate, so "tight" and "too big" stay as they are.
export type Found = CatalogModel & { fit: Fit | null; judged: "estimate" | "measured" };
export function discover(catalog: CatalogModel[], memory: ModelMemory | null, filters: Filters, speeds: Map<string, number> = new Map()): Found[] {
  const size = SIZES.find((s) => s.id === filters.size);
  return catalogFor(memory, catalog)
    .filter((m) => (!filters.use || m.goodFor.includes(filters.use)) && (!filters.can || m.capabilities.includes(filters.can)) && (!size || size.fits(m.sizeGb)))
    .map((m): Found => {
      const fit = memory && fitFor(m, memory);
      const speed = speeds.get(m.name);
      if (speed === undefined || (fit !== "good" && fit !== "slow")) return { ...m, fit, judged: "estimate" };
      // Slow is said before tight: once it is known not to be slow, what is left to say is how tightly it fits.
      if (!isSlow(speed) && fitFor({ ...m, mixture: true }, memory!) === "tight") return { ...m, fit: "tight", judged: "estimate" };
      return { ...m, fit: isSlow(speed) ? "slow" : "good", judged: "measured" };
    })
    .sort((a, b) => (a.fit && b.fit ? ORDER[a.fit] - ORDER[b.fit] || b.sizeGb - a.sizeGb : a.sizeGb - b.sizeGb));
}

// The latest benchmark of a model on one engine: a figure measured on this computer, never mixed with estimates.
export const measured = (results: BenchmarkResult[], engine: string, model: string) =>
  results.filter((r) => r.engine === engine && r.model === model).reduce<BenchmarkResult | null>((a, b) => (a && a.createdAt >= b.createdAt ? a : b), null);

export const isSlow = (tokensPerSecond: number) => tokensPerSecond < SLOW_TOKENS_PER_SECOND;

// How much a model has to read for each word, to tell which of two is quicker. A mixture of experts reads a part of
// itself, and gains less than that part suggests: counting a third of its size is a cautious rule of thumb.
const toRead = (m: Pick<CatalogModel, "sizeGb" | "mixture">) => (m.mixture ? m.sizeGb / 3 : m.sizeGb);
// A model that isn't in the catalog doesn't say its size here: only a small one is sure to be quicker.
const UNKNOWN = { sizeGb: 8, goodFor: ["chat"] as GoodFor[] };

// What to try instead of a model that measured slow: one from the catalog for the same kind of work that should be
// clearly quicker (half as much to read, or less) and fits here. One that is installed comes first, then the best
// fit, then the largest. Null when there is none. `speeds` are those measured here, by model.
export function quickerModel(
  slow: string,
  { memory, installed, speeds, catalog = CATALOG }: { memory: ModelMemory; installed: string[]; speeds: Map<string, number>; catalog?: CatalogModel[] },
): CatalogModel | null {
  const { goodFor, ...size } = catalog.find((m) => m.name === slow) ?? UNKNOWN;
  const here = (m: CatalogModel) => (installed.includes(m.name) ? 0 : 1);
  return (
    discover(catalog, memory, NO_FILTERS, speeds)
      .filter((m) => m.name !== slow && (m.fit === "good" || m.fit === "tight") && !isSlow(speeds.get(m.name) ?? Infinity))
      .filter((m) => m.goodFor.some((use) => goodFor.includes(use)) && toRead(m) <= toRead(size) / 2)
      .sort((a, b) => here(a) - here(b))[0] ?? null
  );
}
