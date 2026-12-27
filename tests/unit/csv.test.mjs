// Reading the CSV of a reply (lib/csv.ts).
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseCsv, separatorOf } from "../../lib/csv.ts";

it("cells may be quoted, and hold separators, line breaks and quotes", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",\n'), [["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", ""]]);
  assert.deepEqual(parseCsv('a, "b, c" , d'), [["a", "b, c", "d"]]);
  assert.deepEqual(parseCsv('5" pipe,"",x'), [['5" pipe', "", "x"]]);
});

it("empty lines are skipped, rows may differ in length", () => {
  assert.deepEqual(parseCsv("\na,b,c\n\n1\n,,\n"), [["a", "b", "c"], ["1"], ["", "", ""]]);
  assert.deepEqual(parseCsv(" \n"), []);
});

it("the separator is the one the first line uses", () => {
  assert.equal(separatorOf("name;price\nx;1,20"), ";");
  assert.equal(separatorOf("\nname\tprice, taxed\tnote"), "\t");
  assert.equal(separatorOf('"a;b;c",d'), ",");
  assert.equal(separatorOf("one"), ",");
  assert.deepEqual(parseCsv("name;price\nCaffè;1,20"), [["name", "price"], ["Caffè", "1,20"]]);
  assert.deepEqual(parseCsv("a,b\tc", "\t"), [["a,b", "c"]]);
});

it("a quote never closed loses nothing, and a long one takes no time", () => {
  assert.deepEqual(parseCsv('a,b\n1,"open\n2,3'), [["a", "b"], ["1", "open\n2,3"]]);
  const start = performance.now();
  assert.equal(parseCsv("1,2,3\n".repeat(200_000)).length, 200_000);
  parseCsv('"'.repeat(1_000_001));
  assert.ok(performance.now() - start < 2000);
});
