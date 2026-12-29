// The folders a backup passes through (lib/temp-folder.ts) hold the user's chats: none is left when the app ends.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { it } from "node:test";
import { tempFolder } from "../../lib/temp-folder.ts";

it("only its owner can open it, and it goes when dropped", () => {
  const { dir, drop } = tempFolder("loam-test-");
  if (process.platform !== "win32") assert.equal(statSync(dir).mode & 0o777, 0o700);
  drop();
  assert.ok(!existsSync(dir));
});

it("goes with the app, should it end halfway", () => {
  const code = `const { tempFolder } = await import(${JSON.stringify(new URL("../../lib/temp-folder.ts", import.meta.url).href)});
    const { dir } = tempFolder("loam-test-"); const fs = await import("node:fs"); fs.writeFileSync(dir + "/backup.db", "x"); console.log(dir); process.exit(0);`;
  const { stdout } = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { encoding: "utf8" });
  assert.match(stdout, /loam-test-/);
  assert.ok(!existsSync(stdout.trim()));
});
