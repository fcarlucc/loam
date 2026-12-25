import { formatTokens } from "@/lib/format";
import type { ReplyStats } from "@/lib/types";

// A context window this full means Ollama will soon start dropping the oldest messages.
export const nearlyFull = (s?: ReplyStats) => !!s?.contextSize && s.contextUsed / s.contextSize >= 0.9;

// `reasoned` says the reply came after reasoning: the engines count those tokens with the answer's, so the
// number is larger than the text on screen, and the line says why.
export function StatsLine({ stats, reasoned = false }: { stats: ReplyStats; reasoned?: boolean }) {
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const details = [
    `${stats.promptTokens} tokens read, ${stats.tokens} generated`,
    `total ${seconds(stats.totalMs)}`,
    ...(stats.loadMs >= 500 ? [`of which ${seconds(stats.loadMs)} loading the model`] : []),
    ...(stats.thinkingMs ? [`of which ${seconds(stats.thinkingMs)} reasoning`] : []),
  ].join(" · ");
  return (
    <span title={details} className="ml-1 self-center text-xs text-muted tabular-nums">
      {stats.tokensPerSecond.toFixed(1)} tok/s · {stats.tokens} tokens{reasoned ? ", reasoning included" : ""}
      {stats.contextSize ? (
        <span className={nearlyFull(stats) ? "text-danger" : undefined}>
          {" "}
          · context {formatTokens(stats.contextUsed)}/{formatTokens(stats.contextSize)}
        </span>
      ) : null}
    </span>
  );
}
