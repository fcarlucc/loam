// Turns a card's SVG into a PNG, in the browser and without the network: the only thing it fetches is the app's own font
// files, from the app itself. An SVG shown as a picture can't use the page's fonts, so they are put inside it.
import { CARD_HEIGHT, CARD_WIDTH } from "./benchmark-card-svg";

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const firstFamily = (value: string) => value.split(",")[0].trim().replace(/^["']|["']$/g, "");

// The file next/font serves for a family, found in the page's own style sheets. A family is cut in one file per
// alphabet: the Latin one, whose range starts at U+0000, is the one with the letters and figures of a card.
async function embedFont(variable: string, name: string) {
  const family = firstFamily(getComputedStyle(document.documentElement).getPropertyValue(variable));
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      if (firstFamily(rule.style.getPropertyValue("font-family")) !== family) continue;
      const range = rule.style.getPropertyValue("unicode-range");
      if (range && !/^U\+0+(-|,|$)/i.test(range.trim())) continue;
      const url = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      if (!url) continue;
      const res = await fetch(new URL(url, sheet.href ?? document.baseURI));
      if (!res.ok) break;
      return `@font-face{font-family:"${name}";font-weight:100 900;src:url(data:font/woff2;base64,${toBase64(await res.arrayBuffer())}) format("woff2")}`;
    }
  }
  throw new Error(`The font ${name} is missing`);
}

// Read once: the fonts don't change while the page is open. A failure isn't kept, so the next try starts again.
let fonts: Promise<string> | null = null;
export function cardFonts() {
  fonts ??= Promise.all([embedFont("--font-geist-sans", "Geist"), embedFont("--font-geist-mono", "Geist Mono")])
    .then((css) => css.join("\n"))
    .catch((e) => {
      fonts = null;
      throw e;
    });
  return fonts;
}

export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// Twice the card's size, so that it stays sharp on dense screens.
export async function svgToPng(svg: string): Promise<Blob> {
  const image = new Image();
  image.src = svgUrl(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH * 2;
  canvas.height = CARD_HEIGHT * 2;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw the picture");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be made"))), "image/png"));
}

export function saveFile(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000); // the browser reads it after the click
}
