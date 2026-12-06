/**
 * The form classifier routes each form at onboarding, and the build refuses any source it
 * cannot fill in place. Protection is never stripped.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyForm } from "../src/build/classify.js";
import { tag } from "../src/build/tagger.js";
import { CATALOG } from "../src/forms/catalog.js";
import { built, editPart } from "./helpers.js";

const pdf = (body: string) => Buffer.from(`%PDF-1.7\n${body}\n%%EOF\n`, "latin1");
const protect = (docx: Buffer) =>
  editPart(docx, "word/settings.xml", (x) => x.replace(/(<w:settings\b[^>]*>)/, `$1<w:documentProtection w:edit="readOnly" w:enforcement="1"/>`));

describe("classification", () => {
  it.each(Object.keys(CATALOG))("%s: the official source is A-docx, and the build record says so", (formId) => {
    const { def, record } = built(formId);
    expect(classifyForm(readFileSync(def.plan.source))).toMatchObject({ format: "docx", mode: "A-docx" });
    expect(record.renderingMode).toBe("A-docx");
  });

  it("a protected .docx is a reconstruction case (B), never unlocked", () => {
    const c = classifyForm(protect(built("fl_divorce_200").source));
    expect(c).toMatchObject({ format: "docx", mode: "B" });
    expect(c.facts.protected).toBe(true);
    expect(c.reason).toMatch(/never removed/);
  });

  it("protection that is not enforced does not change the mode", () => {
    const relaxed = editPart(built("fl_divorce_200").source, "word/settings.xml",
      (x) => x.replace(/(<w:settings\b[^>]*>)/, `$1<w:documentProtection w:edit="readOnly" w:enforcement="0"/>`));
    expect(classifyForm(relaxed).mode).toBe("A-docx");
  });

  it("the build refuses a protected source instead of tagging it", () => {
    const def = CATALOG.fl_divorce_200;
    expect(() => tag(protect(readFileSync(def.plan.source)), def.plan)).toThrow(/SOURCE_NOT_FILLABLE_IN_PLACE/);
  });

  it("PDFs: fillable AcroForm -> A-pdf; encrypted, XFA or flat -> B", () => {
    expect(classifyForm(pdf("1 0 obj << /Type /Catalog /AcroForm 2 0 R >> endobj")).mode).toBe("A-pdf");
    expect(classifyForm(pdf("1 0 obj << /Type /Catalog /AcroForm 2 0 R >> endobj trailer << /Encrypt 9 0 R >>")).mode).toBe("B");
    expect(classifyForm(pdf("1 0 obj << /Type /Catalog /AcroForm << /XFA 3 0 R >> >> endobj")).mode).toBe("B");
    const flat = classifyForm(pdf("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj 4 0 obj << /Producer (Microsoft Word) >> endobj"));
    expect(flat).toMatchObject({ format: "pdf", mode: "B" });
    expect(flat.facts.producer).toBe("Microsoft Word");
  });

  it("refuses to guess when compressed object streams could hide form fields", () => {
    const c = classifyForm(pdf("5 0 obj << /Type /ObjStm /N 10 /Filter /FlateDecode >> stream\nxx\nendstream endobj"));
    expect(c.mode).toBeNull();
    expect(c.reason).toMatch(/PDF parser/);
  });

  it("anything else is unknown", () => {
    expect(classifyForm(Buffer.from("hello")).format).toBe("unknown");
    expect(classifyForm(Buffer.from("PK\u0003\u0004garbage", "latin1")).mode).toBeNull();
  });
});
