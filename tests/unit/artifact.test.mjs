// What of a reply can be previewed, and the document the preview runs (lib/artifact.ts). That the browser really refuses
// what the policy says is in tests/ui/artifact.spec.ts.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { artifactDocument, artifactName, artifactOf, artifactPolicy, asksElsewhere, isFramed, previewSandbox } from "../../lib/artifact.ts";

const SVG = '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';

it("a page, a drawing, a document or a table can be previewed, and nothing else", () => {
  for (const [language, kind] of [["markdown", "markdown"], ["md", "markdown"], ["csv", "csv"], ["TSV", "tsv"]]) {
    assert.deepEqual(artifactOf(language, "a,b"), { kind, code: "a,b" });
    assert.equal(artifactOf(language, " \n"), null);
    assert.equal(isFramed({ kind, code: "" }), false);
  }
  for (const language of ["html", "HTML", "htm"]) assert.equal(artifactOf(language, "<p>hi")?.kind, "html");
  for (const language of ["svg", "xml", ""]) assert.equal(artifactOf(language, SVG)?.kind, "svg");
  assert.equal(artifactOf("xml", `<?xml version="1.0"?>\n<!-- a square -->\n${SVG}`)?.kind, "svg");
  for (const [language, code] of [["html", " \n"], ["js", "alert(1)"], ["xml", "<note><svg/></note>"], ["", "<p>hi"], ["css", "p{}"], ["text", SVG], ["svg", "not a drawing"]]) {
    assert.equal(artifactOf(language, code), null, `${language}: ${code}`);
  }
});

describe("the box it runs in", () => {
  it("never shares the app's origin, nor opens or leads anywhere", () => {
    assert.equal(previewSandbox("html"), "allow-scripts allow-forms");
    assert.equal(previewSandbox("svg"), "", "a drawing needs no script");
  });

  it("allows no address in any directive, for a page as for a drawing", () => {
    for (const kind of ["html", "svg"]) {
      const policy = artifactPolicy(kind);
      assert.match(policy, /^default-src 'none'; /);
      assert.doesNotMatch(policy, /https?:|'self'|\*|connect-src|frame-src|worker-src|"/);
      assert.match(policy, /form-action 'none'/);
      assert.match(policy, /base-uri 'none'/);
    }
    assert.doesNotMatch(artifactPolicy("svg"), /script-src/);
  });

  it("has the policy before anything the model wrote, which stays as it was", () => {
    for (const code of ["<!doctype html><html lang=it><head><title>T</title></head><body>x</body></html>", "<script>1</script>", "--><meta http-equiv=refresh content='0;url=https://example.com'>", "$& $1 $`"]) {
      for (const preview of [true, false]) {
        const page = artifactDocument({ kind: "html", code }, { preview });
        const policy = page.indexOf(`<meta http-equiv="Content-Security-Policy" content="${artifactPolicy("html")}">`);
        assert.ok(policy > 0 && policy < 60);
        assert.ok(page.endsWith(code));
        assert.equal(page.slice(0, page.length - code.length).includes("<script>"), preview, "only the preview has a script of ours, before the page's");
        assert.equal(page.includes("RTCPeerConnection"), preview);
      }
    }
  });
});

it("a long list of comments, with or without a drawing after, takes no time", () => {
  const comments = "<!-- a -->\n".repeat(20_000);
  const start = performance.now();
  assert.equal(artifactOf("xml", `${comments}<note/>`), null);
  assert.equal(artifactOf("xml", `<?xml version="1.0"?>${comments}<!DOCTYPE svg PUBLIC "x">${SVG}`)?.kind, "svg");
  assert.equal(artifactOf("xml", "<!-- never closed <svg>"), null);
  assert.equal(asksElsewhere("<img ".repeat(30_000)), false);
  assert.ok(performance.now() - start < 1000);
});

it("a preview leaves out the links that open a connection by themselves, and a file keeps them", () => {
  const shown = (code) => artifactDocument({ kind: "html", code }, { preview: true });
  for (const link of ['<link rel="preconnect" href="https://outside.example">', "<LINK href=//outside.example rel=dns-prefetch>", '<link rel="pre&#99;onnect" href="https://outside.example">', '<link title=">" rel=preconnect href="https://outside.example">', '<link rel="preconnect" href="data:x" imagesrcset="https://outside.example">']) {
    assert.ok(!shown(`<p>a</p>${link}<p>b</p>`).includes("outside.example"), link);
    assert.ok(shown(`<p>a</p>${link}<p>b</p>`).endsWith("<p>a</p><p>b</p>"));
    assert.ok(artifactDocument({ kind: "html", code: link }, { preview: false }).endsWith(link));
  }
  const inline = '<link rel="stylesheet" href="data:text/css,p{color:red}">';
  // Only the <link> element itself.
  for (const kept of [inline, '<link-card href="x"></link-card>', "<script>for (let i = 0; i<link.length; i++) go((a) => a)</script>"]) assert.ok(shown(kept).endsWith(kept), kept);
});

it("says when a page asks for something from elsewhere, not when it only links or names it", () => {
  for (const code of [
    '<script src="https://cdn.tailwindcss.com"></script>',
    "<script defer src=//cdn.example/x.js></script>",
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=X">',
    '<img alt="a" src="http://example.com/a.png">',
    "<style>@import url(https://example.com/a.css)</style>",
    '<style>body{background:url("https://example.com/a.png")}</style>',
    '<script type="module">import * as THREE from "https://unpkg.com/three"</script>',
    '<script>fetch("https://api.example.com")</script>',
  ]) assert.ok(asksElsewhere(code), code);
  for (const code of ['<a href="https://example.com">x</a>', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', "<p>see https://example.com</p>", '<img src="data:image/png;base64,AA==">', '<script>fetch("/api")</script>']) {
    assert.ok(!asksElsewhere(code), code);
  }
});

it("the file is named after the page's title, with nothing a path could be made of", () => {
  const name = (title) => artifactName({ kind: "html", code: `<title>${title}</title>` });
  assert.equal(name("My To-Do List!"), "my-to-do-list.html");
  assert.equal(name("../../etc/passwd"), "etc-passwd.html");
  assert.equal(name("Tom &amp; Jerry"), "tom-jerry.html");
  assert.equal(name("  "), "page.html");
  assert.equal(name("x".repeat(200)), `${"x".repeat(60)}.html`);
  assert.equal(artifactName({ kind: "svg", code: SVG }), "drawing.svg");
  assert.equal(artifactName({ kind: "markdown", code: "Intro\n\n# Trip to **Rome**\n\n# Other" }), "trip-to-rome.md");
  assert.equal(artifactName({ kind: "markdown", code: "no title\n## Part" }), "document.md");
  assert.equal(artifactName({ kind: "csv", code: "<title>x</title>" }), "table.csv");
  assert.equal(artifactName({ kind: "tsv", code: "a\tb" }), "table.tsv");
});
