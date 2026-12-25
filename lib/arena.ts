import type { ModelChoice } from "./types";

// The blind comparison: two models are drawn for a question, their answers are judged without knowing which
// model wrote which, and the vote reveals them. What is drawn, and what a vote means, is decided here.

// Two different models out of those available, and which one is on the left. Every ordered pair is as likely as
// any other. `random` is Math.random, or a fixed source in the tests.
export function drawPair<T>(models: T[], random: () => number = Math.random): [T, T] | null {
  if (models.length < 2) return null;
  const pick = (n: number) => Math.min(n - 1, Math.floor(random() * n));
  const a = pick(models.length);
  const b = pick(models.length - 1);
  return [models[a], models[b < a ? b : b + 1]];
}

// Which side answers first. Drawn apart from the sides, or the time each answer takes would tell the user
// something about the model on the left.
export const drawOrder = (random: () => number = Math.random): [number, number] => (random() < 0.5 ? [0, 1] : [1, 0]);

// A model that only makes embeddings can't answer.
export const canAnswer = (model: string) => !/embed/i.test(model);

export const VOTES = [
  { id: "a", label: "A is better" },
  { id: "b", label: "B is better" },
  { id: "tie", label: "It's a tie" },
  { id: "bad", label: "Neither is good" },
] as const;
export type Vote = (typeof VOTES)[number]["id"];
export const isVote = (v: unknown): v is Vote => VOTES.some((o) => o.id === v);

// What the vote amounts to, once the names are known. No vote: the round was skipped.
export function verdict(vote: Vote | null, [a, b]: [string, string]) {
  if (vote === "a") return `You preferred ${a} to ${b}.`;
  if (vote === "b") return `You preferred ${b} to ${a}.`;
  if (vote === "tie") return `You found ${a} and ${b} equally good.`;
  if (vote === "bad") return `Neither ${a} nor ${b} convinced you.`;
  return `This round was between ${a} and ${b}.`;
}

// How the two models of a kept vote are called: as the page calls them now, or by their own name if they are gone.
// The same model on two engines is told apart by the engine.
export function voteNames({ a, b }: Pick<ArenaVote, "a" | "b">, options: { choice: ModelChoice; label: string }[]): [string, string] {
  const nameOf = (c: ModelChoice) => options.find((o) => o.choice.engine === c.engine && o.choice.model === c.model)?.label ?? c.model;
  const names: [string, string] = [nameOf(a), nameOf(b)];
  return names[0] === names[1] ? [`${a.model} · ${a.engine}`, `${b.model} · ${b.engine}`] : names;
}

// A vote as it is kept: the two models and the choice. The question and the answers never are.
export type ArenaVote = { id: number; createdAt: number; a: ModelChoice; b: ModelChoice; vote: Vote };
