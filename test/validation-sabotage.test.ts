/**
 * The validators must catch real defects. Each test breaks a correct output in one way
 * and checks that the right layer fails. A validator that never fails proves nothing.
 */
import { describe, expect, it } from "vitest";
import { CATALOG } from "../src/forms/catalog.js";
import { blocks, els, loadDocx, norm, paraText, referencedFooters, saveDocx, structure } from "../src/ooxml.js";
import { assemble, AssemblyError } from "../src/runtime/assemble.js";
import { checkMatter, generate, Refusal } from "../src/runtime/generate.js";
import type { FormDef } from "../src/forms/types.js";
import { validate } from "../src/runtime/validate.js";
import { built, editPart, loadMatter, replaceVisibleText } from "./helpers.js";

const PP = CATALOG.fl_all_family_140;
const pierce = checkMatter(loadMatter("petitioner-limitations-supervised-pierce"));   // keeps A, C, R
const good = generate(PP, pierce, built("fl_all_family_140"));
const source = built("fl_all_family_140").source;
const removed = good.receipt.attachmentsRemoved;

const layer = (doc: Buffer, rem = removed) => Object.fromEntries(validate(doc, source, PP, rem).map((v) => [v.layer, v]));

describe("each layer catches its own kind of defect", () => {
  it("the untouched output passes", () => {
    const v = layer(good.document);
    expect([v.content.ok, v.fidelity.ok, v.assertions.ok]).toEqual([true, true, true]);
  });

  it("content: a field left unrendered", () => {
    const bad = editPart(good.document, "word/document.xml", (x) => replaceVisibleText(x, "Superior Court of Washington, County of Pierce", "Superior Court of Washington, County of {county}", false));
    expect(layer(bad).content.problems).toEqual(["unrendered tag {county}"]);
  });

  it("fidelity: a paragraph of the court form went missing", () => {
    const d = loadDocx(good.document);
    const p = blocks(d.xml).find((b) => b.localName === "p" && norm(paraText(b)).startsWith("Superior Court of Washington"))!;
    p.parentNode!.removeChild(p);
    expect(layer(saveDocx(d)).fidelity.problems.join()).toMatch(/paragraphs: expected/);
  });

  it("fidelity: the page margins were changed", () => {
    const bad = editPart(good.document, "word/document.xml", (x) => x.replace(/(<w:pgMar[^>]*w:left=")(\d+)/, (_m, pre, n) => `${pre}${Number(n) + 360}`));
    expect(layer(bad).fidelity.problems).toContain("page size / margins differ from the official form");
  });

  /** Generate with one rule broken, so the document disagrees with itself. */
  const broken = (patch: Partial<FormDef>): string => {
    try {
      generate({ ...PP, ...patch }, pierce, built("fl_all_family_140"));
    } catch (e) {
      expect((e as Refusal).code).toBe("VALIDATION_FAILED");
      return JSON.stringify((e as Refusal).details);
    }
    throw new Error("the broken document passed validation");
  };

  it("assertions: section 3 says 'Complete Attachment A' but A was removed", () => {
    expect(broken({ include: (m) => ({ ...PP.include(m), A: false }) })).toMatch(/Attachment A: main-body boxes say it applies but it is absent/);
  });

  it("assertions: a box ticked for an attachment that is not there", () => {
    expect(broken({ context: (m, cap) => ({ ...PP.context(m, cap), chk_3c_yes: "X", chk_3c_no: "  " }) }))
      .toMatch(/Attachment B: main-body boxes say it applies but it is absent/);
  });

  it("assertions: section 5 says no residential schedule but Attachment R is there", () => {
    expect(broken({ context: (m, cap) => ({ ...PP.context(m, cap), chk_5_residential: "  ", chk_5_limited: "X" }) }))
      .toMatch(/Attachment R: main-body boxes say it does not apply but it is present/);
  });

  it("assertions: an override that keeps everything, but an attachment was removed anyway", () => {
    const po = checkMatter({
      ...loadMatter("petitioner-limitations-supervised-pierce"),
      parentingPlan: { ...loadMatter("petitioner-limitations-supervised-pierce").parentingPlan, protectionOrderProceeding: true },
    });
    expect(PP.override!(po)).toBe("protection-order");
    try {
      generate({ ...PP, include: (m) => ({ ...PP.include(m), B: false }) }, po, built("fl_all_family_140"));
    } catch (e) {
      expect((e as Refusal).code).toBe("VALIDATION_FAILED");
      expect(JSON.stringify((e as Refusal).details)).toMatch(/an override keeps every attachment, but B removed/);
      return;
    }
    throw new Error("the broken document passed validation");
  });

  it("assertions: under the override a box that says an attachment applies still needs it present", () => {
    const po = checkMatter({
      ...loadMatter("petitioner-limitations-supervised-pierce"),
      parentingPlan: { ...loadMatter("petitioner-limitations-supervised-pierce").parentingPlan, protectionOrderProceeding: true },
    });
    const d = generate(PP, po, built("fl_all_family_140"));
    // validate the full document as if A were absent: its heading is there, so check the one-way rule via removed=["A"]
    const v = validate(d.document, source, PP, ["A"], { keepAll: true }).find((x) => x.layer === "assertions")!;
    expect(v.problems.join("\n")).toMatch(/Attachment A: main-body boxes say it applies but it is absent/);
  });

  it("assertions: an orphan section that still uses a removed attachment's footer", () => {
    // simulate the classic bug: remove Attachment B's content but leave its section break
    const d = loadDocx(built("fl_all_family_140").tagged);
    const all = blocks(d.xml);
    const start = all.findIndex((b) => b.localName === "p" && norm(paraText(b)).startsWith("Attachment B:"));
    const nextHeading = all.findIndex((b, i) => i > start && b.localName === "p" && norm(paraText(b)).startsWith("Attachment C:"));
    for (let i = start; i < nextHeading - 1; i++) all[i].parentNode!.removeChild(all[i]);     // the last block (with the sectPr) stays
    const footers = referencedFooters(loadDocx(saveDocx(d))).join("\n");
    expect(footers).toContain("Attachment B:");
    const v = validate(saveDocx(d), source, PP, ["B"]);
    expect(v.find((x) => x.layer === "assertions")!.problems.join("\n")).toMatch(/Attachment B removed but a section still uses its footer/);
  });
});

describe("assembly over every combination of A, B, C and R", () => {
  const keys = ["A", "B", "C", "R"] as const;
  const subsets = Array.from({ length: 16 }, (_, n) => keys.filter((_k, i) => n & (1 << i)));
  const pristine = structure(loadDocx(source).xml);

  it.each(subsets.map((s) => [s.join("") || "none", s] as const))("keep %s: right headings, right footers, no orphan sections", (_label, keep) => {
    const include = Object.fromEntries(keys.map((k) => [k, keep.includes(k)]));
    const r = assemble(source, PP.attachments, include);
    const d = loadDocx(r.doc);
    const text = els(d.xml, "p").map((p) => norm(paraText(p)));
    const footers = referencedFooters(d).join("\n");
    for (const a of PP.attachments) {
      const kept = keep.includes(a.key);
      expect(text.filter((t) => t.startsWith(norm(a.heading))).length, `${a.key} heading`).toBe(kept ? 1 : 0);
      expect(footers.includes(a.footerLabel), `${a.key} footer`).toBe(kept);
    }
    // main body is untouched: its sections and footers are all still there
    expect(footers).toContain("FL All Family 140");
    const s = structure(d.xml);
    expect(s.sections).toBeLessThanOrEqual(pristine.sections);
    expect(s.pageSetup.every((x) => pristine.pageSetup.includes(x))).toBe(true);
    // every bookmark still has both ends
    const ids = (local: string) => els(d.xml, local).map((e) => e.getAttribute("w:id")).sort();
    expect(ids("bookmarkStart")).toEqual(ids("bookmarkEnd"));
  });

  it("refuses an attachment with no decision", () => {
    expect(() => assemble(source, PP.attachments, { A: true, B: true, C: true })).toThrow(AssemblyError);
  });

  it("refuses when a heading is duplicated (cannot tell where the attachment starts)", () => {
    const d = loadDocx(source);
    const heading = blocks(d.xml).find((b) => b.localName === "p" && norm(paraText(b)).startsWith("Attachment C:"))!;
    heading.parentNode!.insertBefore(heading.cloneNode(true), heading);
    expect(() => assemble(saveDocx(d), PP.attachments, { A: true, B: true, C: true, R: true })).toThrow(/HEADING/);
  });
});
