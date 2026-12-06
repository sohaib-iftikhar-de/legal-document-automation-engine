/**
 * WordprocessingML helpers for real court forms.
 *
 * Official forms are authored by hand in Word, so the same visual thing comes in several
 * shapes: a checkbox may be one run "[  ]" or split "[  " + "] ", a fill-in line is an
 * underlined <w:tab/>, labels are broken into many runs. Everything here works on a
 * paragraph's *segments* (text runs, tabs, breaks) so callers can reason about what a
 * person sees, then edit the underlying runs precisely.
 */
import { createHash } from "node:crypto";
import PizZip from "pizzip";
import { DOMParser, XMLSerializer, type Document as XmlDocument, type Element } from "@xmldom/xmldom";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DOC = "word/document.xml";
const FIXED_DATE = new Date("2000-01-01T00:00:00Z");   // reproducible zips

export interface Docx { zip: PizZip; xml: XmlDocument }

export const sha256 = (buf: Buffer | Uint8Array) => createHash("sha256").update(buf).digest("hex");

export const parseXml = (s: string) => new DOMParser().parseFromString(s, "text/xml");

export function loadDocx(buf: Buffer): Docx {
  const zip = new PizZip(buf);
  const file = zip.file(DOC);
  if (!file) throw new Error("not a .docx: word/document.xml missing");
  return { zip, xml: parseXml(file.asText()) };
}

export function saveDocx(d: Docx): Buffer {
  d.zip.file(DOC, new XMLSerializer().serializeToString(d.xml));
  return zipToBuffer(d.zip);
}

export function zipToBuffer(zip: PizZip): Buffer {
  for (const f of Object.values(zip.files)) (f as { date: Date }).date = FIXED_DATE;
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" }) as Buffer;
}

export const els = (root: XmlDocument | Element, local: string): Element[] =>
  Array.from(root.getElementsByTagNameNS(W, local)) as Element[];

export const kids = (el: Element, local?: string): Element[] =>
  Array.from(el.childNodes).filter(
    (n): n is Element => n.nodeType === 1 && (!local || ((n as Element).namespaceURI === W && (n as Element).localName === local)),
  );

export const body = (xml: XmlDocument): Element => els(xml, "body")[0];

/** Body-level blocks (paragraphs, tables, …) excluding the final section properties. */
export const blocks = (xml: XmlDocument): Element[] => kids(body(xml)).filter((e) => e.localName !== "sectPr");

// ------------------------------------------------------------------ segments

export type Segment =
  | { kind: "text"; run: Element; node: Element; text: string }
  | { kind: "tab"; run: Element; node: Element }
  | { kind: "br"; run: Element; node: Element };

/** Runs of a paragraph in order, including runs inside hyperlinks / smart tags, but not nested paragraphs. */
export function runsOf(p: Element): Element[] {
  const out: Element[] = [];
  const walk = (el: Element) => {
    for (const c of kids(el)) {
      if (c.localName === "r") out.push(c);
      else if (["hyperlink", "smartTag", "ins", "fldSimple", "sdt", "sdtContent"].includes(c.localName ?? "")) walk(c);
    }
  };
  walk(p);
  return out;
}

export function segments(p: Element): Segment[] {
  const out: Segment[] = [];
  for (const run of runsOf(p)) {
    for (const c of kids(run)) {
      if (c.localName === "t") out.push({ kind: "text", run, node: c, text: c.textContent ?? "" });
      else if (c.localName === "tab") out.push({ kind: "tab", run, node: c });
      else if (c.localName === "br" || c.localName === "cr") out.push({ kind: "br", run, node: c });
    }
  }
  return out;
}

/** What a person reads: text, with tabs as \t and line breaks as \n. */
export const segText = (segs: Segment[]) => segs.map((s) => (s.kind === "text" ? s.text : s.kind === "tab" ? "\t" : "\n")).join("");

export const paraText = (p: Element) => segText(segments(p));

/** Normalised for matching: collapse spaces (incl. NBSP), tidy around tabs, trim. */
export const norm = (s: string) =>
  s.replace(/[  ]+/g, " ").replace(/ *\t[\t ]*/g, "\t").replace(/ *\n */g, "\n").replace(/^[\s]+|[\s]+$/g, "");

export const isUnderlined = (run: Element) => {
  const rPr = kids(run, "rPr")[0];
  const u = rPr && kids(rPr, "u")[0];
  return Boolean(u && u.getAttributeNS(W, "val") !== "none");
};

/** Has this paragraph got a section break (it ends a Word section)? */
export const sectionBreakOf = (p: Element): Element | undefined => {
  const pPr = kids(p, "pPr")[0];
  return pPr ? kids(pPr, "sectPr")[0] : undefined;
};

export function newTextNode(xml: XmlDocument, text: string): Element {
  const t = xml.createElementNS(W, "w:t");
  t.setAttribute("xml:space", "preserve");
  t.appendChild(xml.createTextNode(text));
  return t;
}

/** A run carrying `text`, formatted like `like` (or like the paragraph mark). */
export function newRun(p: Element, text: string, like?: Element): Element {
  const xml = p.ownerDocument!;
  const r = xml.createElementNS(W, "w:r");
  const rPr = like ? kids(like, "rPr")[0] : kids(kids(p, "pPr")[0] ?? p, "rPr")[0];
  if (rPr) {
    const copy = rPr.cloneNode(true) as Element;
    // a paragraph mark's rPr may carry revision/paragraph-only children; keep formatting only
    for (const c of kids(copy)) if (["ins", "del", "rPrChange"].includes(c.localName ?? "")) copy.removeChild(c);
    r.appendChild(copy);
  }
  r.appendChild(newTextNode(xml, text));
  return r;
}

/**
 * Replace the characters [start, end) of a paragraph's visible text with `replacement`.
 * The span must lie entirely in text segments (no tabs/breaks inside). The replacement is
 * written into the first affected text node, so it keeps that run's formatting.
 */
export function replaceSpan(p: Element, start: number, end: number, replacement: string): void {
  let pos = 0;
  let written = false;
  for (const s of segments(p)) {
    const len = s.kind === "text" ? s.text.length : 1;
    const a = pos, b = pos + len;
    pos = b;
    if (b <= start || a >= end) continue;
    if (s.kind !== "text") throw new Error("span crosses a tab or line break");
    const from = Math.max(start, a) - a, to = Math.min(end, b) - a;
    const t = s.text;
    s.node.textContent = t.slice(0, from) + (written ? "" : replacement) + t.slice(to);
    written = true;
  }
  if (!written) throw new Error("span not found");
}

// ------------------------------------------------------------------ footers and relationships

export function relationships(zip: PizZip): Map<string, string> {
  const f = zip.file("word/_rels/document.xml.rels");
  const map = new Map<string, string>();
  if (!f) return map;
  const x = parseXml(f.asText());
  for (const r of Array.from(x.getElementsByTagName("Relationship"))) {
    map.set(r.getAttribute("Id") ?? "", "word/" + (r.getAttribute("Target") ?? "").replace(/^\/?word\//, ""));
  }
  return map;
}

export function partText(zip: PizZip, name: string): string {
  const f = zip.file(name);
  if (!f) return "";
  return els(parseXml(f.asText()), "p").map(paraText).join("\n");
}

/** Text of every footer actually referenced by a section in the document. */
export function referencedFooters(d: Docx): string[] {
  const rels = relationships(d.zip);
  const ids = els(d.xml, "footerReference").map((f) => f.getAttributeNS(R, "id") ?? "");
  return [...new Set(ids)].map((id) => partText(d.zip, rels.get(id) ?? ""));
}

export function allFooters(zip: PizZip): { name: string; text: string }[] {
  return Object.keys(zip.files)
    .filter((n) => /^word\/footer\d*\.xml$/.test(n))
    .sort()
    .map((n) => ({ name: n, text: partText(zip, n) }));
}

/** Structural fingerprint used by the fidelity check. */
export function structure(xml: XmlDocument) {
  const ser = new XMLSerializer();
  const sect = els(xml, "sectPr");
  const pageSetup = sect.map((s) => [...kids(s, "pgSz"), ...kids(s, "pgMar")].map((e) => ser.serializeToString(e)).join(""));
  return {
    paragraphs: els(xml, "p").length,
    tables: els(xml, "tbl").length,
    rows: els(xml, "tr").length,
    sections: sect.length,
    pageSetup: [...new Set(pageSetup)].sort(),
  };
}
