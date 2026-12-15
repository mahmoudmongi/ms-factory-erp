// Minimal first-sheet XLSX reader (Office Open XML) with no third-party
// dependency: unzip stored/deflated entries via DecompressionStream, then
// parse sharedStrings + the first worksheet with small regex scanners.
// Handles files produced by Excel, LibreOffice and this app's own exporter
// (inline strings). Formulas are read as their cached values.

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, "").toUpperCase();
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

type ZipEntry = { name: string; method: number; compressedSize: number; localOffset: number };

function findEntries(data: Uint8Array): ZipEntry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // End of central directory: search backwards for its signature.
  let eocd = -1;
  for (let i = data.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Invalid XLSX: zip end record not found");
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = centralOffset;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(data.slice(p + 46, p + 46 + nameLength));
    entries.push({ name, method, compressedSize, localOffset });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflate(data: Uint8Array, entry: ZipEntry): Promise<string> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const nameLength = view.getUint16(entry.localOffset + 26, true);
  const extraLength = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = data.slice(start, start + entry.compressedSize);
  let bytes: Uint8Array;
  if (entry.method === 0) {
    bytes = raw;
  } else if (entry.method === 8) {
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else {
    throw new Error(`Unsupported XLSX compression method ${entry.method}`);
  }
  return new TextDecoder().decode(bytes);
}

function sharedStrings(xml: string): string[] {
  const result: string[] = [];
  for (const match of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const parts = [...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1]));
    result.push(parts.join(""));
  }
  return result;
}

function firstSheetPath(workbookXml: string, relsXml: string): string {
  const sheetMatch = workbookXml.match(/<sheet[^>]*r:id="([^"]+)"/);
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) rels.set(m[1], m[2]);
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)) rels.set(m[2], m[1]);
  const target = sheetMatch ? rels.get(sheetMatch[1]) : undefined;
  const clean = (target || "worksheets/sheet1.xml").replace(/^\//, "").replace(/^xl\//, "");
  return clean.startsWith("xl/") ? clean : `xl/${clean}`;
}

function cellValue(attrs: string, body: string, shared: string[]): string {
  const type = /t="([^"]+)"/.exec(attrs)?.[1] || "";
  if (type === "inlineStr") {
    return [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");
  }
  const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
  const raw = unescapeXml(v.trim());
  if (type === "s") return shared[Number(raw)] ?? "";
  if (type === "b") return raw === "1" ? "true" : "false";
  return raw;
}

/** Read the first worksheet of an .xlsx file as a rows-of-strings matrix. */
export async function readXlsxFirstSheet(source: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const data = source instanceof Uint8Array ? source : new Uint8Array(source);
  const entries = findEntries(data);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const read = async (name: string): Promise<string | null> => {
    const entry = byName.get(name) || byName.get(`xl/${name}`);
    return entry ? inflate(data, entry) : null;
  };
  const sharedXml = await read("xl/sharedStrings.xml");
  const shared = sharedXml ? sharedStrings(sharedXml) : [];
  const workbookXml = (await read("xl/workbook.xml")) || "";
  const relsXml = (await read("xl/_rels/workbook.xml.rels")) || "";
  const sheetXml = await read(firstSheetPath(workbookXml, relsXml));
  if (!sheetXml) throw new Error("Invalid XLSX: worksheet not found");
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    for (const cell of rowMatch[1].matchAll(cellRe)) {
      const ref = /r="([A-Z]+\d+)"/i.exec(cell[1])?.[1];
      const index = ref ? columnIndex(ref) : cells.length;
      while (cells.length <= index) cells.push("");
      cells[index] = cell[2] === undefined ? "" : cellValue(cell[1], cell[2], shared);
    }
    while (cells.length && cells[cells.length - 1] === "") cells.pop();
    rows.push(cells);
  }
  while (rows.length && rows[rows.length - 1].every((c) => c === "")) rows.pop();
  return rows;
}
