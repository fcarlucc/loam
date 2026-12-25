// What must hold before a version can be released, checked by .github/workflows/release.yml:
//
//   RELEASE_VERSION=0.2.0 RELEASE_REF=refs/heads/main node scripts/release-check.mjs
//
// It only asks: nothing is published or tagged from here. What can't be checked counts as wrong.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NAME = "loam-ai"; // as in scripts/pack.mjs

// The text under "## [0.2.0] - 2026-12-25" in the changelog, or null if there is no such section.
export function changelogSection(changelog, version) {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => /^## \[?([^\]\s]+)/.exec(line)?.[1] === version);
  if (start < 0) return null;
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## "));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join("\n").trim();
}

// What git and npm say of this version: "free", "taken", or "unknown" when they gave no clear answer.
export function tagState(version, { run = spawnSync } = {}) {
  const { status } = run("git", ["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/v${version}`], { cwd: ROOT, encoding: "utf8" });
  return status === 0 ? "taken" : status === 2 ? "free" : "unknown"; // 2: git reached the repository, and found none
}
export async function npmState(version, { fetchFn = fetch } = {}) {
  try {
    const { status } = await fetchFn(`https://registry.npmjs.org/${NAME}/${version}`, { signal: AbortSignal.timeout(15_000) });
    return status === 200 ? "taken" : status === 404 ? "free" : "unknown";
  } catch {
    return "unknown";
  }
}

export function problemsWith({ version, ref, packageVersion, lockVersion = packageVersion, changelog, tag, npm }) {
  // x.y.z only: a pre-release would become what `npx loam-ai` installs, for want of a dist-tag of its own.
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? "")) return ["The version must be written as 1.2.3."];
  const problems = [];
  if (ref !== "refs/heads/main") problems.push(`A release is made from main, not from ${ref || "(unknown)"}.`);
  if (version !== packageVersion) problems.push(`package.json says ${packageVersion}, not ${version}.`);
  if (lockVersion !== packageVersion) problems.push(`package-lock.json says ${lockVersion}, package.json ${packageVersion}.`);
  if (changelog === null) problems.push("There is no CHANGELOG.md.");
  else if (!changelogSection(changelog, version)) problems.push(`CHANGELOG.md has no section for ${version}, or an empty one.`);
  if (tag !== "free") problems.push(tag === "taken" ? `The tag v${version} exists already.` : `Couldn't find out whether the tag v${version} exists.`);
  if (npm !== "free") problems.push(npm === "taken" ? `${NAME} ${version} is on npm already.` : `Couldn't find out whether ${NAME} ${version} is on npm.`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.env.RELEASE_VERSION;
  const file = join(ROOT, "CHANGELOG.md");
  const valid = /^[\d.]+$/.test(version ?? ""); // nothing else is worth asking about
  const problems = problemsWith({
    version,
    ref: process.env.RELEASE_REF,
    packageVersion: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version,
    lockVersion: JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).version,
    changelog: existsSync(file) ? readFileSync(file, "utf8") : null,
    tag: valid ? tagState(version) : "unknown",
    npm: valid ? await npmState(version) : "unknown",
  });
  for (const problem of problems) console.error(`- ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`${NAME} ${version} can be released.`);
}
