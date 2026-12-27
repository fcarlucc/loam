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
