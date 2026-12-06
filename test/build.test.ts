/**
 * Build-time tagging of the official forms: every field lands exactly where the plan says,
 * and any doubt (a changed form, an ambiguous anchor, a new court revision) stops the build.
 */
import { describe, expect, it } from "vitest";
import { BuildError, tag } from "../src/build/tagger.js";
import { CATALOG } from "../src/forms/catalog.js";
import { loadDocx, structure } from "../src/ooxml.js";
import { built, docText, editPart, replaceVisibleText, reviseFooters, withPlan } from "./helpers.js";

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as BuildError).code; }
  return "NO_ERROR";
};

describe("tagging the official forms", () => {
  it.each(Object.keys(CATALOG))("%s: every planned field is placed exactly once", (formId) => {
    const { def, record, tagged } = built(formId);
    const text = docText(tagged).join("\n");
    for (const t of record.tags) expect(text.split(`{${t}}`).length - 1, t).toBe(1);
    expect(record.revision).toBe(def.plan.revision);
    expect(record.planSteps).toBe(def.plan.steps.length);
  });

  it.each(Object.keys(CATALOG))("%s: only DATA and DERIVED fields are tagged; the rest are listed for a person", (formId) => {
    const { def, record } = built(formId);
    expect(new Set(record.fields.map((f) => f.cls))).toEqual(new Set(["DATA", "DERIVED"]));
    expect(def.manual.length).toBeGreaterThan(0);
    expect(def.manual.every((m) => ["ATTORNEY", "COURT", "GAP"].includes(m.cls))).toBe(true);
  });

  it.each(Object.keys(CATALOG))("%s: tagging changes text only, never the form's structure", (formId) => {
    const { source, tagged } = built(formId);
    expect(structure(loadDocx(tagged).xml)).toEqual(structure(loadDocx(source).xml));
  });

  it("is deterministic: the same form and plan always produce the same bytes", () => {
    const { def, source, record } = built("fl_divorce_201");
    expect(tag(source, def.plan).record.taggedSha256).toBe(record.taggedSha256);
  });

  it("knows how many children each form has room for", () => {
    expect(built("fl_divorce_201").record.tableCapacity).toEqual({ child: 6 });
    expect(built("fl_all_family_140").record.tableCapacity).toEqual({ child: 6 });
  });
});

describe("the build refuses rather than guessing", () => {
  it("refuses a form whose printed revision is not the one the plan was written for", () => {
    const { def, source } = built("fl_divorce_200");
    expect(code(() => tag(reviseFooters(source, "09/2026", "03/2027"), def.plan))).toBe("REVISION_MISMATCH");
  });

  it("refuses a form whose footers disagree about the revision", () => {
    const { def, source } = built("fl_all_family_140");
    const oneFooter = reviseFooters(source, "07/2025", "01/2026", "word/footer1.xml");
    expect(code(() => tag(oneFooter, def.plan))).toBe("REVISION_MISMATCH");
  });

  it("refuses when the anchor text is gone (the court reworded the form)", () => {
    const { def, source } = built("fl_divorce_200");
    const reworded = editPart(source, "word/document.xml", (x) => replaceVisibleText(x, "Email (optional)", "Email address"));
    expect(code(() => tag(reworded, def.plan))).toMatch(/ANCHOR_NOT_FOUND|CHECKBOX_NOT_FOUND/);
  });

  it("refuses an anchor that matches more than one paragraph", () => {
    const { def, source } = built("fl_divorce_201");
    const loose = withPlan(def, {
      steps: [{ kind: "checkbox", cls: "DATA", source: "x", anchor: { startsWith: "[ ]\tNo request." }, label: "No request.", tag: "x" }],
    });
    expect(code(() => tag(source, loose.plan))).toBe("ANCHOR_AMBIGUOUS");
  });

  it("refuses two steps that claim the same blank", () => {
    const { def, source } = built("fl_divorce_200");
    const county = def.plan.steps[0];
    expect(code(() => tag(source, { ...def.plan, steps: [county, { ...county, tag: "county_again" } as typeof county] }))).toBe("ANCHOR_REUSED");
  });

  it("refuses a checkbox label that is not next to a box", () => {
    const { def, source } = built("fl_divorce_200");
    const steps = def.plan.steps.map((s) => (s.kind === "checkbox" && s.tag === "chk_email_service" ? { ...s, label: "Fax" } : s));
    expect(code(() => tag(source, { ...def.plan, steps }))).toBe("CHECKBOX_NOT_FOUND");
  });
});
