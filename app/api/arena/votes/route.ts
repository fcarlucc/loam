import { isVote } from "@/lib/arena";
import { isModelId } from "@/lib/catalog";
import { addVote, clearVotes, getKeepVotes, listVotes, setKeepVotes } from "@/lib/db";
import { isEngineId } from "@/lib/engines/presets";
import { jsonError, readJson } from "@/lib/http";
import type { ModelChoice } from "@/lib/types";

const answer = () => Response.json({ keep: getKeepVotes(), votes: listVotes() });

const isChoice = (v: unknown): v is ModelChoice => {
  const c = v as ModelChoice | null;
  return !!c && typeof c === "object" && isEngineId(c.engine) && typeof c.model === "string" && isModelId(c.model);
};

// The votes of the blind comparison: whether they are kept, and those that are.
export async function GET() {
  return answer();
}

// Turns keeping them on or off. Turning it off leaves the ones already kept: DELETE is what removes them.
export async function PUT(request: Request) {
  const { keep } = await readJson(request);
  if (typeof keep !== "boolean") return jsonError("Invalid value", 400);
  setKeepVotes(keep);
  return answer();
}

// Keeps one vote, if the user wants votes kept. Decided here, not by the page: off means nothing is written.
// `saved` says which it was: the switch may have been changed in another tab.
export async function POST(request: Request) {
  const { a, b, vote } = await readJson(request);
  if (!isChoice(a) || !isChoice(b) || !isVote(vote)) return jsonError("Invalid vote", 400);
  const saved = getKeepVotes();
  if (saved) addVote({ a: { engine: a.engine, model: a.model }, b: { engine: b.engine, model: b.model }, vote });
  return Response.json({ keep: saved, votes: listVotes(), saved });
}

export async function DELETE() {
  clearVotes();
  return answer();
}
