/**
 * Three independent validation layers, run on every generated document.
 *
 *  1. content     no tag left unrendered (generation already refuses unresolved values)
 *  2. fidelity    page size and margins identical to the official form; paragraph, table,
 *                 row and section counts equal the official form minus exactly the removed
 *                 attachments
 *  3. assertions  reads ONLY the output:
 *                   - each kept attachment's heading is present once, each removed one's absent
 *                   - each kept attachment's own footer is referenced by a section, each removed
 *                     one's is not (no orphan "Attachment R p. 1 of 6" pages)
 *                   - the main-body boxes that say an attachment applies agree with what is
 *                     actually in the document. Under an override that keeps everything (a
 *                     protection-order proceeding) the rule is one-way: a box that says an
 *                     attachment applies needs it present, and nothing may have been removed
 *
 * Layer 2 derives its expectation with the same attachment boundaries assembly uses, so on
 * its own it could pass a mistake made identically on both sides. Layer 3 cannot.
 */
import { blocks, els, loadDocx, norm, paraText, referencedFooters, structure } from "../ooxml.js";
import type { FormDef } from "../forms/types.js";
import { locateAttachments } from "./assemble.js";

export interface Verdict {
  layer: "content" | "fidelity" | "assertions";
  ok: boolean;
  problems: string[];
}

/** The fidelity problem that means page format (size, margins) differs, as opposed to structural drift. */
export const PAGE_SETUP_PROBLEM = "page size / margins differ from the official form";

export interface ValidateOptions {
  /** An override kept every attachment (see FormDef.override). */
  keepAll?: boolean;
}

export function validate(output: Buffer, source: Buffer, def: FormDef, removed: string[], opts: ValidateOptions = {}): Verdict[] {
  const out = loadDocx(output);
  const src = loadDocx(source);
  const texts = els(out.xml, "p").map((p) => norm(paraText(p)));

  // ---- 1. content
  const leftovers = texts.flatMap((t) => [...t.matchAll(/\{[a-z0-9_]+\}/g)].map((m) => m[0]));
  const content: Verdict = { layer: "content", ok: leftovers.length === 0, problems: leftovers.map((t) => `unrendered tag ${t}`) };

  // ---- 2. fidelity against the official form
  const p2: string[] = [];
  const s = structure(src.xml), o = structure(out.xml);
  const extraSetup = o.pageSetup.filter((x) => !s.pageSetup.includes(x));
  if (extraSetup.length) p2.push(PAGE_SETUP_PROBLEM);
  let exp = { p: s.paragraphs, t: s.tables, r: s.rows, sect: s.sections };
  if (def.attachments.length && removed.length) {
    const srcBlocks = blocks(src.xml);
    const ranges = locateAttachments(srcBlocks, def.attachments);
    const lastKey = ranges[ranges.length - 1].key;
    for (const key of removed) {
      const r = ranges.find((x) => x.key === key)!;
      for (const blk of srcBlocks.slice(r.start, r.end + 1)) {
        const count = (local: string) => els(blk as never, local).length + (blk.localName === local ? 1 : 0);
        exp = { p: exp.p - count("p"), t: exp.t - count("tbl"), r: exp.r - count("tr"), sect: exp.sect - count("sectPr") };
      }
    }
    // removing the final attachment moves the previous section break into the final section
    if (removed.includes(lastKey)) exp.sect -= 1;
  }
  if (o.paragraphs !== exp.p) p2.push(`paragraphs: expected ${exp.p}, found ${o.paragraphs}`);
  if (o.tables !== exp.t) p2.push(`tables: expected ${exp.t}, found ${o.tables}`);
  if (o.rows !== exp.r) p2.push(`table rows: expected ${exp.r}, found ${o.rows}`);
  if (o.sections !== exp.sect) p2.push(`sections: expected ${exp.sect}, found ${o.sections}`);
  const fidelity: Verdict = { layer: "fidelity", ok: p2.length === 0, problems: p2 };

  // ---- 3. assertions on the output only
  const p3: string[] = [];
  const footers = referencedFooters(out);
  if (opts.keepAll && removed.length) p3.push(`an override keeps every attachment, but ${removed.join(", ")} removed`);
  for (const a of def.attachments) {
    const present = !removed.includes(a.key);
    const headings = texts.filter((t) => t.startsWith(norm(a.heading))).length;
    const withFooter = footers.filter((f) => f.includes(a.footerLabel)).length;
    if (present && headings !== 1) p3.push(`Attachment ${a.key} kept but its heading appears ${headings} times`);
    if (!present && headings !== 0) p3.push(`Attachment ${a.key} removed but its heading is still present`);
    if (present && withFooter === 0) p3.push(`Attachment ${a.key} kept but no section uses its footer`);
    if (!present && withFooter !== 0) p3.push(`Attachment ${a.key} removed but a section still uses its footer (orphan page)`);
    if (a.listedBy.length) {
      const ticked = a.listedBy.some((label) => texts.some((t) => t.startsWith("[X]") && norm(t.slice(3)).startsWith(norm(label))));
      if (opts.keepAll ? ticked && !present : ticked !== present) p3.push(`Attachment ${a.key}: main-body boxes say ${ticked ? "it applies" : "it does not apply"} but it is ${present ? "present" : "absent"}`);
    }
  }
  const assertions: Verdict = { layer: "assertions", ok: p3.length === 0, problems: p3 };

  return [content, fidelity, assertions];
}
