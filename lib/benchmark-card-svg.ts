// The picture of a benchmark card, as an SVG of 1200 by 630: the size social networks and chats show whole. Pure, so
// the same data always gives the same picture. It is seen mostly at half its size or less, so no text is under 22.
import {
  type CardData, type CardModel, CARD_SOURCE, commonEngine, dateText, engineText, formatSpeed, formatTime, hardwareText, modeText, runsText,
} from "./benchmark-card.ts";

export type CardTheme = "light" | "dark";
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

// The app's palette (app/globals.css), written out: a picture can't see the page's CSS variables.
const PALETTE = {
  light: { bg: "#f6f5f1", fg: "#1c1b19", muted: "#646058", line: "#d9d6ce", track: "#e7e5df", bar: "#aaa59a", top: "#d92d2d" },
  dark: { bg: "#1b1c1f", fg: "#e9e9ec", muted: "#9a9ba3", line: "#3b3c42", track: "#2a2b2f", bar: "#696a73", top: "#f4483d" },
};
type Colors = (typeof PALETTE)["light"];

const LEFT = 64;
const RIGHT = CARD_WIDTH - LEFT;

export const escapeXml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

// Every glyph of Geist Mono is 0.6 of the size wide, which is why names are set in it: they can be cut to fit without
// a page to measure them on. Characters it doesn't have (Chinese, emoji) come from another font, about twice as wide.
const cells = (char: string) => {
  const code = char.codePointAt(0)!;
  return code >= 0x2e80 || (code >= 0x1100 && code < 0x1200) ? 2 : 1;
};
const monoWidth = (text: string, size: number) => Array.from(text).reduce((n, c) => n + cells(c), 0) * size * 0.6;
export function fitMono(text: string, size: number, width: number) {
  if (monoWidth(text, size) <= width) return text;
  let cut = "";
  for (const char of text) {
    if (monoWidth(`${cut}${char}…`, size) > width) break;
    cut += char;
  }
  return `${cut.replace(/[\s:._-]+$/, "")}…`;
}

// A name too long for its place loses the publisher first ("hf.co/someone/"), since the model is what the card is about.
const fitName = (name: string, size: number, width: number) =>
  fitMono(monoWidth(name, size) <= width ? name : (name.split("/").at(-1) || name), size, width);

// The first parts of a line that fit in this many characters: the most important ones come first.
function joinWithin(parts: (string | null | false | undefined)[], max: number) {
  let line = "";
  for (const part of parts) {
    if (!part) continue;
    const longer = line ? `${line} · ${part}` : part;
    if (longer.length <= max) line = longer;
  }
  return line;
}
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

type TextStyle = { size: number; fill: string; weight?: number; mono?: boolean; anchor?: "end" | "middle"; spacing?: number };
const text = (x: number, y: number, content: string, s: TextStyle) =>
  `<text x="${x}" y="${y}" font-size="${s.size}" fill="${s.fill}" font-weight="${s.weight ?? 400}"${s.mono ? ' class="mono"' : ""}${s.anchor ? ` text-anchor="${s.anchor}"` : ""}${s.spacing ? ` letter-spacing="${s.spacing}"` : ""}>${escapeXml(content)}</text>`;
const rule = (y: number, c: Colors, from = LEFT, to = RIGHT) => `<path d="M${from} ${y}H${to}" stroke="${c.line}" stroke-width="1.5"/>`;

// A speed in large figures with its unit small beside it: one text, so that the unit follows whatever the width is.
const headline = (x: number, y: number, speed: number, size: number, c: Colors) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="600" letter-spacing="${-size * 0.045}" fill="${c.fg}">${formatSpeed(speed)}<tspan dx="${size * 0.1}" font-size="${Math.max(28, size * 0.24)}" font-weight="400" letter-spacing="0" fill="${c.muted}">tok/s</tspan></text>`;

// A bar from zero to the median, with a fine mark from the slowest run to the fastest one.
function bar(x: number, y: number, width: number, height: number, m: CardModel, scale: number, fill: string, c: Colors) {
  const { median, min, max, runs } = m.generation;
  const at = (n: number) => Math.round((x + (n / scale) * width) * 10) / 10;
  const middle = y + height / 2;
  const steady = at(max) - at(min) < 6; // too close for two ends: one mark
  const range =
    runs > 1 && steady ? `<path d="M${at(median)} ${y - 4}V${y + height + 4}" stroke="${c.fg}" stroke-width="2.5"/>` : runs > 1 ? `<path d="M${at(min)} ${middle}H${at(max)}M${at(min)} ${y - 4}V${y + height + 4}M${at(max)} ${y - 4}V${y + height + 4}" stroke="${c.fg}" stroke-width="2.5" fill="none"/>` : "";
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" fill="${c.track}"/><rect x="${x}" y="${y}" width="${Math.max(3, at(median) - x)}" height="${height}" rx="3" fill="${fill}"/>${range}`;
}

// The icon (docs/brand/icon.svg) and the name.
const brand = (c: Colors) => `<g transform="translate(${LEFT} 48) scale(${56 / 1024})">
<rect width="1024" height="1024" rx="230" fill="url(#tile)"/>
<path d="M250 262a56 56 0 0 1 56-56h88a56 56 0 0 1 56 56v202a146 146 0 0 0 146 146h122a56 56 0 0 1 56 56v98a56 56 0 0 1-56 56H306a56 56 0 0 1-56-56z" fill="url(#ember)"/><circle cx="662" cy="354" r="112" fill="url(#seed)"/></g>
${text(LEFT + 72, 87, "Loam", { size: 32, weight: 600, fill: c.fg, spacing: -0.6 })}`;

// Top right: the computer, if the user shares it, and the engine, if it is one for all. A computer with a long name
// takes both lines, so that its graphics card, which matters most to the speed, is never what gets cut.
function context(data: CardData, c: Colors) {
  const engine = commonEngine(data);
  const h = data.hardware;
  const whole = h ? hardwareText(h) : "";
  const [first, second] =
    h && whole.length > 72 ? [hardwareText({ ...h, gpu: null, os: null }), [hardwareText({ ...h, chip: null, memoryGb: null }), engine].filter(Boolean).join(" · ")] : [whole, engine];
  const style = { size: 24, anchor: "end" } as const;
  if (first && second) return text(RIGHT, 70, cut(first, 72), { ...style, fill: c.fg }) + text(RIGHT, 102, cut(second, 72), { ...style, fill: c.muted });
  return first || second ? text(RIGHT, 85, first || second, { ...style, fill: first ? c.fg : c.muted }) : "";
}

function footer(data: CardData, c: Colors) {
  const how = joinWithin([runsText(data), `Protocol ${data.protocol}`, dateText(data), modeText(data)], 74);
  return rule(546, c) + text(LEFT, 588, how, { size: 22, fill: c.muted }) + text(RIGHT, 588, CARD_SOURCE, { size: 22, fill: c.muted, anchor: "end" });
}

// The first round number above the fastest run: the end of the scale when there is no other model to compare with.
function roundAbove(n: number) {
  const unit = 10 ** Math.floor(Math.log10(n));
  const end = unit * ([1.5, 2, 3, 4, 5, 6, 8, 10].find((step) => step * unit > n * 1.05) ?? 15);
  return Number(end.toPrecision(2)); // 0.3, not 0.30000000000000004
}

// One model: its speed as large as it goes, everything else measured beside it, and the bar on a scale of its own.
function oneModel(data: CardData, c: Colors) {
  const [m] = data.models;
  const { generation: g, reading, readingLong, firstTokenMs, loadMs } = m;
  const stats = [
    g.runs > 1 && ["Range", `${formatSpeed(g.min)} to ${formatSpeed(g.max)} tok/s`],
    firstTokenMs && ["First token", formatTime(firstTokenMs.median)],
    readingLong ? ["Reading, long prompt", `${formatSpeed(readingLong.median)} tok/s`] : reading && ["Reading", `${formatSpeed(reading.median)} tok/s`],
    loadMs && ["Cold load", formatTime(loadMs)],
  ].filter((s) => Array.isArray(s));

  const column = 716;
  const width = (stats.length ? column - 56 : RIGHT) - LEFT;
  const size = monoWidth(m.model, 38) <= width ? 38 : 30;
  const sub = joinWithin([m.parameters && `${m.parameters} parameters`, m.quantization], 48);
  const scale = roundAbove(g.max);
  const rowHeight = 56;
  const top = 278 - (stats.length * rowHeight) / 2; // centred on the block to its left
  return [
    text(LEFT, 188, fitName(m.model, size, width), { size, weight: 500, mono: true, fill: c.fg }),
    sub && text(LEFT, 228, sub, { size: 24, fill: c.muted }),
    headline(LEFT - 6, 390, g.median, stats.length || sub ? 168 : 216, c),
    ...stats.map(([label, value], i) => {
      const y = top + i * rowHeight;
      return (i ? rule(y, c, column) : "") + text(column, y + 37, label, { size: 24, fill: c.muted }) + text(RIGHT, y + 37, value, { size: 26, weight: 500, fill: c.fg, anchor: "end" });
    }),
    bar(LEFT, 440, RIGHT - LEFT, 20, m, scale, c.top, c),
    text(LEFT, 500, "0", { size: 22, fill: c.muted }),
    text(CARD_WIDTH / 2, 500, "Generation speed", { size: 22, fill: c.muted, anchor: "middle" }),
    text(RIGHT, 500, `${scale} tok/s`, { size: 22, fill: c.muted, anchor: "end" }),
  ];
}

// Two to five: the fastest in large figures on the left, all of them on one scale on the right.
function manyModels(data: CardData, c: Colors) {
  const { models } = data;
  const [first] = models;
  const x = 484;
  const width = RIGHT - x;
  const scale = Math.max(...models.map((m) => m.generation.max));
  const mixedEngines = !commonEngine(data);
  const roomy = models.length <= 3; // room for a line of details under each bar
  // Speeds measured on different prompts don't compare, so the long one is shown only if every model has it.
  const long = models.every((m) => m.readingLong);

  const center = 325;
  const pitch = models.length === 2 ? 140 : roomy ? 122 : models.length === 4 ? 94 : 76;
  const rowHeight = roomy ? 88 : 50;
  const start = center - ((models.length - 1) * pitch + rowHeight) / 2;
  const rows = models.map((m, i) => {
    const y = start + i * pitch;
    const reading = long ? m.readingLong : m.reading;
    // The name comes first: what else is said beside it depends on the room it leaves.
    const name = fitName(m.model, 26, width - 116);
    const room = Math.floor((width - 116 - monoWidth(name, 26) - 14) / 12.5);
    const aside = roomy ? "" : joinWithin([mixedEngines && engineText(m.engine), m.quantization, m.parameters], Math.min(room, 32));
    const details = joinWithin(
      [
        m.parameters,
        m.quantization,
        mixedEngines && engineText(m.engine),
        m.firstTokenMs && `First token ${formatTime(m.firstTokenMs.median)}`,
        reading && `${long ? "Long prompt" : "Reading"} ${formatSpeed(reading.median)} tok/s`,
      ],
      60,
    );
    return [
      `<text x="${x}" y="${y + 24}" font-size="26" fill="${c.fg}" class="mono">${escapeXml(name)}${aside ? `<tspan dx="14" class="sans" font-size="22" fill="${c.muted}">${escapeXml(aside)}</tspan>` : ""}</text>`,
      text(RIGHT, y + 24, formatSpeed(m.generation.median), { size: 30, weight: 600, fill: c.fg, anchor: "end" }),
      bar(x, y + 38, width, 14, m, scale, i ? c.bar : c.top, c),
      roomy && details ? text(x, y + 84, details, { size: 22, fill: c.muted }) : "",
    ].join("");
  });

  const wide = formatSpeed(first.generation.median).length > 4 || first.generation.median >= 1000;
  return [
    text(LEFT, center - 92, "Generation speed", { size: 24, fill: c.muted }),
    headline(LEFT - 4, center + 34, first.generation.median, wide ? 108 : 132, c),
    text(LEFT, center + 92, fitName(first.model, 26, x - LEFT - 48), { size: 26, weight: 500, mono: true, fill: c.top }),
    ...rows,
  ];
}

// `fontCss` holds the @font-face rules of "Geist" and "Geist Mono" with the fonts inside: an SVG shown as a picture
// loads nothing, not even the fonts of the page it is on.
export function cardSvg(data: CardData, { theme, fontCss = "" }: { theme: CardTheme; fontCss?: string }) {
  const c = PALETTE[theme];
  const body = data.models.length === 0 ? [] : data.models.length === 1 ? oneModel(data, c) : manyModels(data, c);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
<defs><style>${fontCss}
text,.sans{font-family:"Geist",sans-serif}.mono{font-family:"Geist Mono",monospace}</style>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2b2f"/><stop offset="1" stop-color="#060607"/></linearGradient>
<linearGradient id="ember" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a4f"/><stop offset="1" stop-color="#bf1a1f"/></linearGradient>
<linearGradient id="seed" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a3a4ad"/><stop offset="1" stop-color="#74757e"/></linearGradient></defs>
<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${c.bg}"/>
${brand(c)}
${context(data, c)}
${body.filter(Boolean).join("\n")}
${data.models.length ? footer(data, c) : ""}
</svg>`;
}

// The picture in words, for who can't see it.
export function cardAlt(data: CardData) {
  if (!data.models.length) return "Empty benchmark card";
  const speeds = data.models.map((m) => `${m.model} ${formatSpeed(m.generation.median)} tokens per second`).join(", ");
  return `Benchmark card. Generation speed: ${speeds}. ${runsText(data)}, protocol ${data.protocol}, ${dateText(data)}.${data.hardware ? ` Hardware: ${hardwareText(data.hardware)}.` : ""}`;
}
