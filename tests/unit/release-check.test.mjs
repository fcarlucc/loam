// What stops a release (scripts/release-check.mjs), and what the workflow that makes one may never do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { changelogSection, npmState, problemsWith, tagState } from "../../scripts/release-check.mjs";

const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2027-01-10\n\n### Added\n\n- A thing\n\n## [0.1.0] - 2026-11-02\n\nFirst.\n";
const good = { version: "0.2.0", ref: "refs/heads/main", packageVersion: "0.2.0", changelog: CHANGELOG, tag: "free", npm: "free" };

describe("what stops a release", () => {
  it("nothing, when all is in order", () => assert.deepEqual(problemsWith(good), []));

  it("each thing out of order, by itself", () => {
    const cases = [
      [{ ref: "refs/heads/feature" }, /from main/],
      [{ ref: undefined }, /from main/],
      [{ packageVersion: "0.1.0" }, /package\.json says 0\.1\.0/],
      [{ lockVersion: "0.1.0" }, /package-lock\.json says 0\.1\.0/],
      [{ changelog: null }, /no CHANGELOG/],
      [{ changelog: "## [0.2.0]\n\n## [0.1.0]\n\nFirst." }, /an empty one/],
      [{ tag: "taken" }, /tag v0\.2\.0 exists/],
      [{ tag: "unknown" }, /Couldn't find out whether the tag/],
      [{ npm: "taken" }, /on npm already/],
      [{ npm: "unknown" }, /Couldn't find out whether loam-ai/],
    ];
    for (const [change, expected] of cases) {
      const problems = problemsWith({ ...good, ...change });
      assert.equal(problems.length, 1, JSON.stringify(change));
      assert.match(problems[0], expected);
    }
  });

  it("a version that isn't one", () => {
    for (const version of ["", undefined, "v0.2.0", "0.2", "0.2.0-beta.1", "0.2.0; rm -rf /", "0.2.0\n", "00.2.0"]) {
      assert.deepEqual(problemsWith({ ...good, version }), ["The version must be written as 1.2.3."], String(version));
    }
  });

  it("the changelog's section is the version's own", () => {
    assert.equal(changelogSection(CHANGELOG, "0.2.0"), "### Added\n\n- A thing");
    assert.equal(changelogSection(CHANGELOG, "0.1.0"), "First.");
    assert.equal(changelogSection(CHANGELOG, "0.2"), null);
    assert.equal(changelogSection(CHANGELOG, "Unreleased"), "");
  });

  it("no clear answer from git or npm isn't taken for a yes", async () => {
    for (const [status, state] of [[0, "taken"], [2, "free"], [128, "unknown"], [null, "unknown"]]) assert.equal(tagState("1.0.0", { run: () => ({ status }) }), state);
    for (const [status, state] of [[200, "taken"], [404, "free"], [500, "unknown"], [403, "unknown"]]) assert.equal(await npmState("1.0.0", { fetchFn: async () => ({ status }) }), state);
    assert.equal(await npmState("1.0.0", { fetchFn: () => Promise.reject(new Error("offline")) }), "unknown");
  });
});

describe("the release workflow", () => {
  const text = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
  const code = text.replace(/^\s*#.*$/gm, "");

  it("is only ever started by hand, and is a rehearsal unless told otherwise", () => {
    const triggers = code.slice(code.indexOf("\non:"), code.indexOf("\npermissions:"));
    assert.deepEqual([...triggers.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]), ["workflow_dispatch"]);
    assert.match(triggers, /publish:[\s\S]*default: false\n\s+type: boolean/);
  });

  it("publishes from one job, which waits for an approval, with no token", () => {
    assert.equal(code.split("npm publish").length, 2);
    assert.equal(code.split("id-token: write").length, 2);
    const publish = code.slice(code.indexOf("\n  publish:\n", code.indexOf("\njobs:")));
    assert.match(publish, /if: \$\{\{ inputs\.publish \}\}/);
    assert.match(publish, /environment: npm-release/);
    assert.match(publish, /id-token: write/);
    assert.match(publish, /npm publish "\.\/loam-ai-/);
    assert.doesNotMatch(code, /secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN|contents: write/);
  });

  it("never puts what was typed in the form into a script", () => {
    for (const line of code.split("\n").filter((l) => l.includes("${{"))) assert.match(line, /^\s+(- )?[\w-]+: \$\{\{ [\w.-]+ \}\}\s*$/, line);
  });
});
