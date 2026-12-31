// lib/catalog.json is where models are added by people who don't touch the code: what is wrong with an entry is
// said here, by CI, before anyone reads it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import Ajv from "ajv";
import { fitFor, isValidModelName } from "../../lib/catalog.ts";

const read = (file) => JSON.parse(readFileSync(new URL(`../../lib/${file}`, import.meta.url), "utf8"));
const catalog = read("catalog.json");
const validate = new Ajv({ allErrors: true, multipleOfPrecision: 6 }).compile(read("catalog.schema.json"));
const problems = (data) => (validate(data) ? [] : validate.errors.map((e) => `${e.dataPath} ${e.message}`));
const duplicates = (list) => list.filter((x, i) => list.indexOf(x) !== i);

describe("the model catalog", () => {
  it("follows its schema", () => assert.deepEqual(problems(catalog), []));

  it("names each model once", () => {
    assert.deepEqual(duplicates(catalog.models.map((m) => m.name)), []);
    assert.deepEqual(duplicates(catalog.models.map((m) => m.label)), []);
  });

  it("holds names the app can ask Ollama for, smallest first", () => {
    for (const m of catalog.models) assert.ok(isValidModelName(m.name), m.name);
    const sizes = catalog.models.map((m) => m.sizeGb);
    assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b));
  });

  it("says a model is good with images or at reasoning only if it can do it", () => {
    for (const m of catalog.models) {
      for (const use of ["vision", "reasoning"]) if (m.goodFor.includes(use)) assert.ok(m.capabilities.includes(use), `${m.name}: ${use}`);
    }
  });

  it("has something that runs well on a small computer, with or without a graphics card", () => {
    for (const memory of [{ kind: "unified", ramGb: 8 }, { kind: "cpu", ramGb: 8 }, { kind: "gpu", ramGb: 16, gpuGb: 6 }]) {
      assert.ok(catalog.models.some((m) => fitFor(m, memory) === "good"), JSON.stringify(memory));
    }
  });

  it("the schema refuses what it should", () => {
    const [first] = catalog.models;
    const broken = (change) => problems({ ...catalog, models: [{ ...first, ...change }] });
    assert.equal(broken({}).length, 0);
    for (const change of [{ name: "no-tag" }, { sizeGb: "2 GB" }, { sizeGb: 2.345 }, { goodFor: [] }, { capabilities: ["telepathy"] }, { extra: 1 }, { mixture: false }, { appleSilicon: "yes" }, { license: undefined }]) {
      assert.ok(broken(change).length > 0, JSON.stringify(change));
    }
  });
});
