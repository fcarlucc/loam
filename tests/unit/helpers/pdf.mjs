// One page in Japanese ("日本語"), written with one of the encodings that PDFs refer to by name instead of carrying them,
// under a line in English if asked.
export function japanesePdf(english = "") {
  const text = `BT ${english ? `/F1 12 Tf 50 700 Td (${english}) Tj /F2 12 Tf 0 -40 Td` : "/F2 12 Tf 50 700 Td"} <93FA967B8CEA> Tj ET`;
  return build([
    null,
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 8 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /MS-Gothic /Encoding /90ms-RKSJ-H /DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Gothic /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 7 0 R /DW 1000 >>",
    "<< /Type /FontDescriptor /FontName /MS-Gothic /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ]);
}

// Small PDFs made on the spot: one string per page (null for a page with nothing written on it).
export function pdf(pages, { encrypted = false } = {}) {
  const objects = [null, "<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  for (const [i, text] of pages.entries()) {
    const lines = (text ?? "").split("\n").map((l) => `(${l.replace(/[\\()]/g, "\\$&")}) Tj T*`);
    const stream = text === null ? "0 0 100 100 re f" : `BT /F1 12 Tf 14 TL 50 750 Td ${lines.join(" ")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  }
  // A password nobody has: the check values match none.
  if (encrypted) objects.push(`<< /Filter /Standard /V 1 /R 2 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> /P -4 >>`);
  return build(objects, encrypted);
}

function build(objects, encrypted = false) {
  let out = "%PDF-1.4\n";
  const at = [];
  for (let n = 1; n < objects.length; n++) {
    at[n] = Buffer.byteLength(out, "latin1");
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const start = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R ${encrypted ? `/Encrypt ${objects.length - 1} 0 R /ID [<00><00>] ` : ""}>>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
