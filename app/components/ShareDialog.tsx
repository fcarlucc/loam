"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CARD_MAX_MODELS, cardData, cardJson, cardMarkdown, commonHardware, hardwareText, newestProtocol, publicModelName, whyExcluded } from "@/lib/benchmark-card";
import { CARD_HEIGHT, CARD_WIDTH, cardAlt, cardSvg, type CardTheme } from "@/lib/benchmark-card-svg";
import { cardFonts, saveFile, svgToPng, svgUrl } from "@/lib/card-image";
import type { BenchmarkResult } from "@/lib/types";
import { XIcon } from "./icons";

const THEMES: { id: CardTheme; label: string }[] = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];
const buttonClass = "rounded-lg border border-border px-3 py-1.5 text-sm hover:border-accent disabled:opacity-40 disabled:hover:border-border";

// Makes a card of the latest results, to post somewhere: a picture, or the same data as JSON or Markdown. It is all
// done in the page, and what may be on a card is decided in lib/benchmark-card.ts.
export function ShareDialog({
  results,
  engineName,
  onClose,
}: {
  results: BenchmarkResult[];
  engineName: (id: string) => string; // the user's own name for it: shown in this dialog, never on the card
  onClose: () => void;
}) {
  const protocol = newestProtocol(results);
  const [chosen, setChosen] = useState<number[]>(() =>
    results
      .filter((r) => whyExcluded(r, protocol) === null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, CARD_MAX_MODELS)
      .map((r) => r.id),
  );
  const [theme, setTheme] = useState<CardTheme>(() => (document.documentElement.dataset.theme === "light" ? "light" : "dark"));
  const [withHardware, setWithHardware] = useState(false);
  const [fontCss, setFontCss] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
    let alive = true;
    cardFonts().then(
      (css) => alive && setFontCss(css),
      () => alive && setError("The card's fonts could not be read, so the picture can't be made. JSON and Markdown still work. Reload the page to try again."),
    );
    return () => {
      alive = false;
    };
  }, []);

  // In the order of the card, the fastest first.
  const listed = useMemo(() => [...results].sort((a, b) => b.tokensPerSecond - a.tokensPerSecond), [results]);
  const manyEngines = new Set(results.map((r) => r.engine)).size > 1;
  const picked = useMemo(() => results.filter((r) => chosen.includes(r.id)), [results, chosen]);
  const hardware = commonHardware(picked);
  const data = useMemo(() => cardData(picked, { hardware: withHardware }), [picked, withHardware]);
  const svg = useMemo(() => (fontCss === null ? null : cardSvg(data, { theme, fontCss })), [data, theme, fontCss]);
  const empty = data.models.length === 0;
  const full = chosen.length >= CARD_MAX_MODELS;

  // Close the native modal first: while it is open the rest of the page is inert and can't take focus back.
  function close() {
    dialogRef.current?.close();
    onClose();
  }

  // What each button does, and what is said when it is done.
  async function act(done: string, action: () => void | Promise<void>) {
    setError(null);
    setMessage("");
    try {
      await action();
      setMessage(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }
  const fileName = (extension: string) => `loam-benchmark-${data.models.map((m) => m.date).sort().at(-1)}.${extension}`;
  const saveText = (content: string, type: string, extension: string) => saveFile(new Blob([content], { type }), fileName(extension));

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
      aria-labelledby="share-title"
      className="m-auto max-h-[90vh] w-[min(94vw,44rem)] rounded-2xl border border-border surface-glossy p-0 text-fg backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-5 pr-2">
          <h2 id="share-title" className="text-sm font-semibold">
            Share a benchmark card
          </h2>
          <button onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            <XIcon width={16} height={16} />
          </button>
        </div>

        <div tabIndex={0} role="region" aria-label="Card and options" className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 -outline-offset-2 sm:p-5">
          <div className="shrink-0 overflow-hidden rounded-lg border border-border bg-surface-2" style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}` }}>
            {empty ? (
              <p className="flex h-full items-center justify-center px-4 text-center text-sm text-muted">Choose at least one model.</p>
            ) : (
              // The very picture that is saved, made in the page: there is nothing for next/image to optimize.
              // eslint-disable-next-line @next/next/no-img-element
              svg && <img src={svgUrl(svg)} alt={cardAlt(data)} width={CARD_WIDTH} height={CARD_HEIGHT} className="block h-auto w-full" />
            )}
          </div>

          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-xs font-medium text-muted">Models on the card, up to {CARD_MAX_MODELS}</legend>
            <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {listed.map((r) => {
              const checked = chosen.includes(r.id);
              const excluded = whyExcluded(r, protocol);
              return (
                <div key={r.id} className="min-w-0 text-sm">
                  <label className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={excluded !== null || (full && !checked)}
                      aria-describedby={excluded ? `share-why-${r.id}` : undefined}
                      onChange={(e) => setChosen((c) => (e.target.checked ? [...c, r.id] : c.filter((id) => id !== r.id)))}
                      className="shrink-0 accent-accent"
                    />
                    <span className={`truncate font-mono text-[13px] ${excluded ? "text-muted" : ""}`}>{publicModelName(r.model)}{manyEngines && ` · ${engineName(r.engine)}`}</span>
                  </label>
                  {excluded && (
                    <p id={`share-why-${r.id}`} className="pl-[21px] text-xs text-muted">
                      {excluded}
                    </p>
                  )}
                </div>
              );
            })}
            </div>
            {full && results.length > CARD_MAX_MODELS && <p className="text-xs text-muted">The card is full. Untick a model to choose another.</p>}
          </fieldset>

          <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <fieldset className="flex items-center gap-4 text-sm">
              <legend className="mb-1.5 text-xs font-medium text-muted">Theme</legend>
              {THEMES.map((t) => (
                <label key={t.id} className="flex items-center gap-2">
                  <input type="radio" name="card-theme" checked={theme === t.id} onChange={() => setTheme(t.id)} className="accent-accent" />
                  {t.label}
                </label>
              ))}
            </fieldset>
            <div className="min-w-0 text-sm">
              <p className="mb-1.5 text-xs font-medium text-muted">Privacy</p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={withHardware && hardware !== null}
                  disabled={hardware === null}
                  aria-describedby="share-hardware"
                  onChange={(e) => setWithHardware(e.target.checked)}
                  className="shrink-0 accent-accent"
                />
                Include this computer&apos;s hardware
              </label>
              <p id="share-hardware" className="pl-[21px] text-xs text-muted">
                {hardware ? hardwareText(hardware) : empty ? "Choose a model first." : "Not known for every model chosen."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-border p-4 sm:px-5">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void act("PNG saved.", async () => saveFile(await svgToPng(svg!), fileName("png")))}
              disabled={empty || svg === null}
              className="rounded-lg bg-accent-grad px-3 py-1.5 text-sm font-medium text-accent-fg disabled:opacity-40"
            >
              Save PNG
            </button>
            <button onClick={() => void act("JSON saved.", () => saveText(cardJson(data), "application/json", "json"))} disabled={empty} className={buttonClass}>
              Save JSON
            </button>
            <button onClick={() => void act("Markdown saved.", () => saveText(cardMarkdown(data), "text/markdown", "md"))} disabled={empty} className={buttonClass}>
              Save Markdown
            </button>
            <button onClick={() => void act("Markdown copied.", () => navigator.clipboard.writeText(cardMarkdown(data)))} disabled={empty} className={buttonClass}>
              Copy Markdown
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <p className="text-xs text-muted">
            Made on this computer: nothing is uploaded. <span role="status">{message}</span>
          </p>
        </div>
      </div>
    </dialog>
  );
}
