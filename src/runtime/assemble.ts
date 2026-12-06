/**
 * Conditional assembly for composite forms: remove whole attachments the matter does not
 * need, BEFORE values are rendered, so tags inside a removed attachment are never asked
 * for a value.
 *
 * An attachment is a run of Word sections: it starts at its heading and ends with the
 * section break before the next attachment (or the end of the document). Each section
 * carries its own footer ("… Attachment A: Limitations p. 1 of 8"), so the section break
 * must go with the content, or a blank page with an orphan footer is left behind.
 *
 * Refuses rather than guessing: a heading missing or duplicated, an attachment that does
 * not end on a section break, an attachment with no decision.
 */
import type { Element } from "@xmldom/xmldom";
import { blocks, body, els, kids, loadDocx, norm, paraText, saveDocx, sectionBreakOf } from "../ooxml.js";
import type { AttachmentDef } from "../forms/types.js";

export class AssemblyError extends Error {
  constructor(public code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export interface Range { key: string; start: number; end: number }

/** Locate each attachment as [start, end] block indexes. */
export function locateAttachments(all: Element[], defs: AttachmentDef[]): Range[] {
  const starts = defs.map((d) => {
    const hits = all.map((b, i) => (b.localName === "p" && norm(paraText(b)).startsWith(norm(d.heading)) ? i : -1)).filter((i) => i >= 0);
    if (hits.length !== 1) throw new AssemblyError("HEADING", `Attachment ${d.key} heading "${d.heading}" found ${hits.length} times`);
    return { key: d.key, start: hits[0] };
  }).sort((a, b) => a.start - b.start);

  return starts.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].start - 1 : all.length - 1;
    if (i + 1 < starts.length) {
      const last = all[end];
      if (last.localName !== "p" || !sectionBreakOf(last)) {
        throw new AssemblyError("SECTION_BOUNDARY", `Attachment ${s.key} does not end on a section break; removing it would mix footers`);
      }
    }
    if (i === 0) {
      const before = all[s.start - 1];
      if (!before || before.localName !== "p" || !sectionBreakOf(before)) {
        throw new AssemblyError("SECTION_BOUNDARY", `Attachment ${s.key} does not start a new section`);
      }
    }
    return { key: s.key, start: s.start, end };
  });
}

/** Remove bookmark starts/ends whose partner was removed with an attachment. */
function balanceBookmarks(root: Element): number {
  const starts = els(root as never, "bookmarkStart");
  const ends = els(root as never, "bookmarkEnd");
  const id = (e: Element) => e.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "id");
  const startIds = new Set(starts.map(id)), endIds = new Set(ends.map(id));
  let n = 0;
  for (const e of ends) if (!startIds.has(id(e))) { e.parentNode!.removeChild(e); n++; }
  for (const s of starts) if (!endIds.has(id(s))) { s.parentNode!.removeChild(s); n++; }
  return n;
}

export interface AssemblyResult {
  doc: Buffer;
  kept: string[];
  removed: string[];
}

export function assemble(tagged: Buffer, defs: AttachmentDef[], include: Partial<Record<string, boolean>>): AssemblyResult {
  if (defs.length === 0) return { doc: tagged, kept: [], removed: [] };
  const d = loadDocx(tagged);
  const b = body(d.xml);
  const all = blocks(d.xml);
  const ranges = locateAttachments(all, defs);

  for (const def of defs) if (include[def.key] === undefined) throw new AssemblyError("UNDECIDED", `no decision for Attachment ${def.key}`);
  const kept = ranges.filter((r) => include[r.key]).map((r) => r.key);
  const removed = ranges.filter((r) => !include[r.key]).map((r) => r.key);

  for (const r of ranges) {
    if (include[r.key]) continue;
    for (let i = r.start; i <= r.end; i++) b.removeChild(all[i]);
  }

  // If the document's final attachment was removed, the content now ends with a section
  // break whose following section is empty but still carries that attachment's footer.
  // Make the last remaining section the document's final section instead.
  const remaining = blocks(d.xml);
  const last = remaining[remaining.length - 1];
  const trailing = last && last.localName === "p" ? sectionBreakOf(last) : undefined;
  if (trailing) {
    const finalSect = kids(b, "sectPr")[0];
    b.replaceChild(trailing.cloneNode(true), finalSect);
    trailing.parentNode!.removeChild(trailing);
  }

  balanceBookmarks(b);
  return { doc: saveDocx(d), kept: ranges.map((r) => r.key).filter((k) => kept.includes(k)), removed };
}
