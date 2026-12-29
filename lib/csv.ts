// Reads the CSV of a reply into rows, to show it as a table. What people call CSV varies: here cells may be separated by
// commas, semicolons (where the comma is for decimals) or tabs, and quoted ones may hold separators, line breaks and
// doubled quotes. Nothing is refused: what isn't quite CSV shows as it can.

// The one the first line has most of, outside quotes. A comma if there is none.
export function separatorOf(text: string) {
  const counts = new Map([[",", 0], [";", 0], ["\t", 0]]);
  let quoted = false;
  for (const c of text.trimStart()) {
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "\n") break;
    else if (counts.has(c)) counts.set(c, counts.get(c)! + 1);
  }
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

export function parseCsv(text: string, separator = separatorOf(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false; // inside the quotes
  let wasQuoted = false;
  const endCell = () => {
    row.push(wasQuoted ? cell : cell.trim());
    cell = "";
    wasQuoted = false;
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0]) rows.push(row); // not an empty line
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !wasQuoted && !cell.trim()) {
      cell = ""; // the space some leave after a separator
      quoted = wasQuoted = true;
    } else if (c === separator) endCell();
    else if (c === "\n") endRow();
    else if (c === "\r" && text[i + 1] === "\n") continue;
    else if (!(wasQuoted && c === " ")) cell += c;
  }
  endRow();
  return rows;
}
