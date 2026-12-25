// A benchmark to share: what goes on the card, and the card as JSON and as Markdown. The picture is drawn from the
// same data in lib/benchmark-card-svg.ts. Pure: nothing here reads the page, the network or the database.
//
// Privacy is by ALLOW-LIST. Every field of the card is named and built one by one below, and no object of a result is
// copied as it is, so whatever a result comes to hold later stays out until someone adds it here on purpose.
import type { BenchmarkDetails, BenchmarkMode, Spread } from "./benchmark-types";
import { BUILTIN_OLLAMA_ID, KIND_LABEL, PRESETS } from "./engines/presets.ts";
import type { BenchmarkResult } from "./types";

export const CARD_MAX_MODELS = 5;
export const CARD_SOURCE = "github.com/fcarlucc/loam";

// The middle value, the lowest and the highest, and how many valid runs they come from.
export type Figure = { median: number; min: number; max: number; runs: number };
export type CardModel = {
  model: string;
  engine: { name: string; version: string | null } | null;
  parameters: string | null;
  quantization: string | null;
  mode: BenchmarkMode | null; // null: one run, from before there were modes
  date: string; // YYYY-MM-DD, where the computer is
  loam: string | null;
  generation: Figure; // tok/s
  reading: Figure | null; // tok/s, short prompt
  readingLong: Figure | null; // tok/s, long prompt: another measure, never shown as the one above
  firstTokenMs: Figure | null;
  loadMs: number | null; // a cold start only: a model already in memory takes no time to load
};
export type CardHardware = { chip: string | null; memoryGb: number | null; gpu: { name: string | null; memoryGb: number | null } | null; os: string | null };
export type CardData = { protocol: number; models: CardModel[]; hardware: CardHardware | null }; // fastest first

// --- Text that comes from outside ---

// One line of visible characters. Control characters would also make the picture's XML invalid.
const tidy = (text: string, max: number) =>
  Array.from(text.replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim()).slice(0, max).join("");
const matching = (value: unknown, pattern: RegExp) => (typeof value === "string" && pattern.test(value.trim()) ? value.trim() : null);
const VERSION = /^v?\d[\w.+-]{0,23}$/;
const PARAMETERS = /^\d[\d.x]{0,9} ?[KMBT]$/i;
const QUANTIZATION = /^[\w.-]{1,20}$/;

const PUBLIC_REGISTRIES = new Set(["hf.co", "huggingface.co", "registry.ollama.ai", "ollama.com"]);

// A model's name as it can be shown. llama.cpp and MLX may name a model by where its file is, which says who the user
// is and how their disk is laid out, and a private registry's name says where they work: of those only the last part stays.
// "publisher/model" and the public registries are names, and stay whole.
export function publicModelName(name: string) {
  const text = tidy(name, 300);
  const parts = text.split(/[\\/]+/).filter(Boolean);
  const last = parts.at(-1) ?? "model";
  const rooted = /^[\\/~.]|^[a-z]:[\\/]|^[a-z][a-z\d+.-]*:\/|^file:|\\/i.test(text);
  const registry = PUBLIC_REGISTRIES.has(parts[0]?.toLowerCase());
  const file = /\.(gguf|ggml|bin|safetensors)$/i.test(last) && !registry;
  const elsewhere = parts.length > 1 && !registry && (parts.length > 2 || /[.:@]/.test(parts[0]));
  return tidy(rooted || file || elsewhere ? last : text, 120);
}

// The engine by its product name. What the user called it is their own text ("Anna's server"), so it's used only when it
// is the name of a preset. Results without details have just the engine's id: only the built-in Ollama can be told.
function publicEngine(result: BenchmarkResult): CardModel["engine"] {
  const engine = result.details?.engine;
  if (!engine) return result.engine === BUILTIN_OLLAMA_ID ? { name: KIND_LABEL.ollama, version: null } : null;
  const preset = PRESETS.find((p) => p.name === engine.name && p.kind === engine.kind);
  const name = preset?.name ?? (engine.kind === "ollama" ? KIND_LABEL.ollama : KIND_LABEL.openai);
  return { name, version: matching(engine.version, VERSION) };
}

// --- Figures ---

const round = (n: number) => Math.round(n * 100) / 100;
const usable = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const figure = (s: Spread | null | undefined): Figure | null =>
  s && usable(s.median) && usable(s.min) && usable(s.max) ? { median: round(s.median), min: round(s.min), max: round(s.max), runs: Number(s.count) || 1 } : null;
// The columns of the table, for results without details. They hold 0 for what the engine didn't say.
const single = (n: number): Figure | null => (usable(n) ? { median: round(n), min: round(n), max: round(n), runs: 1 } : null);
const measured = (details: BenchmarkDetails | null, spread: Spread | null | undefined, column: number) => (details ? figure(spread) : single(column));

function dayOf(time: number) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function cardModel(r: BenchmarkResult): CardModel | null {
  const d = r.details;
  const generation = measured(d, d?.generation, r.tokensPerSecond);
  if (!generation) return null;
  const load = d ? d.loadMs : r.cold ? r.loadMs : null;
  return {
    model: publicModelName(r.model),
    engine: publicEngine(r),
    parameters: matching(d?.model.parameters, PARAMETERS),
    quantization: matching(d?.model.quantization, QUANTIZATION),
    mode: d && (["quick", "standard", "extended"] as const).includes(d.mode) ? d.mode : null,
    date: dayOf(r.createdAt),
    loam: matching(d?.loam, VERSION),
    generation,
    reading: r.protocol < 2 ? null : measured(d, d?.reading, r.promptPerSecond), // too high in protocol 1
    readingLong: r.protocol < 2 ? null : figure(d?.longReading),
    firstTokenMs: figure(d?.firstToken),
    loadMs: usable(load) ? Math.round(load) : null,
  };
}

const OS_NAME: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };
const gb = (bytes: unknown) => (usable(bytes) ? Math.round(bytes / 1024 ** 3) : null);

function cardHardware(r: BenchmarkResult): CardHardware | null {
  const h = r.details?.hardware;
  if (!h) return null;
  return {
    chip: typeof h.chip === "string" ? tidy(h.chip, 48) || null : null,
    memoryGb: gb(h.memoryBytes),
    gpu: h.gpu ? { name: typeof h.gpu.name === "string" ? tidy(h.gpu.name, 48) || null : null, memoryGb: gb(h.gpu.memoryBytes) } : null,
    os: Object.hasOwn(OS_NAME, h.platform) ? OS_NAME[h.platform] : null,
  };
}

// The computer all these results were measured on, or null if one doesn't say, or says another.
export function commonHardware(results: BenchmarkResult[]): CardHardware | null {
  const all = results.map(cardHardware);
  return all[0] && all.every((h) => JSON.stringify(h) === JSON.stringify(all[0])) ? all[0] : null;
}

// --- The card ---

export const newestProtocol = (results: BenchmarkResult[]) => Math.max(0, ...results.filter((r) => cardModel(r)).map((r) => r.protocol));

// Why a result can't be on a card of this protocol, in words for the user; null if it can.
export function whyExcluded(r: BenchmarkResult, protocol: number): string | null {
  if (!cardModel(r)) return "This run has no generation speed.";
  if (r.protocol !== protocol) return `Measured with protocol ${r.protocol}: its figures don't compare with protocol ${protocol}. Run it again to include it.`;
  return null;
}

// The data of a card. The rules hold here too, whatever the dialog lets through: one protocol, five models at most.
export function cardData(results: BenchmarkResult[], { hardware }: { hardware: boolean }): CardData {
  const protocol = newestProtocol(results);
  const chosen = results.filter((r) => whyExcluded(r, protocol) === null).slice(0, CARD_MAX_MODELS);
  const models = chosen.map(cardModel).filter((m) => m !== null);
  return { protocol, models: models.sort((a, b) => b.generation.median - a.generation.median), hardware: hardware ? commonHardware(chosen) : null };
}

// --- Words shared by the picture and the Markdown ---

export const formatSpeed = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1));
export const formatTime = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`);
export const engineText = (e: CardModel["engine"]) => (e ? [e.name, e.version].filter(Boolean).join(" ") : "");

// The engine, when it is the same for every model.
export function commonEngine(data: CardData) {
  const names = new Set(data.models.map((m) => engineText(m.engine)));
  return names.size === 1 ? [...names][0] : "";
}

export function runsText(data: CardData) {
  const counts = data.models.map((m) => m.generation.runs);
  const [low, high] = [Math.min(...counts), Math.max(...counts)];
  if (high === 1) return data.models.length > 1 ? "Single run each" : "Single run";
  if (low === 1) return `1 to ${high} runs per model`;
  return low === high ? `Median of ${high} runs` : `Median of ${low} to ${high} runs`;
}

export function modeText(data: CardData) {
  const modes = new Set(data.models.map((m) => m.mode));
  if (modes.has(null)) return ""; // a run from before there were modes: none to name for the whole card
  const [mode] = modes;
  return modes.size > 1 ? "Mixed modes" : mode ? `${mode[0].toUpperCase()}${mode.slice(1)} mode` : "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateText(data: CardData) {
  const days = data.models.map((m) => m.date).sort();
  const words = (day: string, year = true) => {
    const [y, m, d] = day.split("-").map(Number);
    return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ""}`;
  };
  const [first, last] = [days[0], days[days.length - 1]];
  return first === last ? words(last) : `${words(first, first.slice(0, 4) !== last.slice(0, 4))} to ${words(last)}`;
}

export function hardwareText(h: CardHardware) {
  const graphics = h.gpu && [h.gpu.name ?? "Graphics card", h.gpu.memoryGb && `${h.gpu.memoryGb} GB`].filter(Boolean).join(" ");
  return [h.chip, h.memoryGb && `${h.memoryGb} GB memory`, graphics, h.os].filter(Boolean).join(" · ");
}

// --- JSON and Markdown ---

export function cardJson(data: CardData) {
  const card = {
    format: "loam-benchmark-card",
    version: 1,
    source: `https://${CARD_SOURCE}`,
    units: { generation: "tokens per second", reading: "tokens per second", readingLong: "tokens per second", firstTokenMs: "milliseconds", loadMs: "milliseconds" },
    protocol: data.protocol,
    models: data.models,
    ...(data.hardware ? { hardware: data.hardware } : {}),
  };
  return `${JSON.stringify(card, null, 2)}\n`;
}

// Everything Markdown or HTML could take for markup, so that a name is only ever a name.
const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}[\]<>|#&~!@]/g, "\\$&");

export function cardMarkdown(data: CardData) {
  const range = (f: Figure) => (f.runs > 1 ? `${formatSpeed(f.min)} to ${formatSpeed(f.max)}` : "");
  const columns: { title: string; numeric?: boolean; cell: (m: CardModel) => string }[] = [
    { title: "Model", cell: (m) => m.model },
    { title: "Parameters", cell: (m) => m.parameters ?? "" },
    { title: "Quantization", cell: (m) => m.quantization ?? "" },
    { title: "Engine", cell: (m) => engineText(m.engine) },
    { title: "Generation, tok/s", numeric: true, cell: (m) => formatSpeed(m.generation.median) },
    { title: "Min to max", numeric: true, cell: (m) => range(m.generation) },
    { title: "Reading, tok/s", numeric: true, cell: (m) => (m.reading ? formatSpeed(m.reading.median) : "") },
    { title: "Reading a long prompt, tok/s", numeric: true, cell: (m) => (m.readingLong ? formatSpeed(m.readingLong.median) : "") },
    { title: "First token", numeric: true, cell: (m) => (m.firstTokenMs ? formatTime(m.firstTokenMs.median) : "") },
    { title: "Cold load", numeric: true, cell: (m) => (m.loadMs ? formatTime(m.loadMs) : "") },
  ];
  // A column nobody has a figure for says nothing; a single gap in one is a dash.
  const shown = columns.filter((c) => data.models.some((m) => c.cell(m)));
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const versions = [...new Set(data.models.map((m) => m.loam).filter((v) => v !== null))];
  const how = [runsText(data), modeText(data), `Protocol ${data.protocol}`, dateText(data)].filter(Boolean).join(" · ");
  return [
    "### Local model speed",
    "",
    row(shown.map((c) => c.title)),
    row(shown.map((c) => (c.numeric ? "---:" : "---"))),
    ...data.models.map((m) => row(shown.map((c) => escapeMarkdown(c.cell(m)) || "-"))),
    "",
    ...(data.hardware ? [`Hardware: ${escapeMarkdown(hardwareText(data.hardware))}`, ""] : []),
    `${how}. Measured with [Loam](https://${CARD_SOURCE})${versions.length === 1 ? ` ${versions[0]}` : ""}.`,
    "",
  ].join("\n");
}
