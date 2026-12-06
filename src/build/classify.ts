/**
 * Form classifier: decides at onboarding HOW a court form can be filled.
 *
 *   A-docx  the official .docx is published: populate it in place (all of Washington)
 *   A-pdf   a fillable, unencrypted AcroForm PDF: fill its fields in place
 *   B       secured, flattened or no usable source: reconstruct, with the official form
 *           as the specification
 *
 * Protection is never stripped. A protected .docx or an encrypted PDF is a reconstruction
 * case, not a bypass case.
 *
 * PDFs are inspected at byte level, without a PDF parser. When compressed object streams
 * could hide the document catalog, the classifier says it cannot tell (mode: null) instead
 * of guessing.
 */
import PizZip from "pizzip";

export type RenderingMode = "A-docx" | "A-pdf" | "B";

export interface Classification {
  format: "docx" | "pdf" | "unknown";
  mode: RenderingMode | null;          // null: could not be decided; a person must look
  reason: string;
  facts: Record<string, number | boolean | string>;
}

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

function classifyDocx(buf: Buffer): Classification {
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    return { format: "unknown", mode: null, reason: "a damaged or unreadable zip archive", facts: {} };
  }
  const doc = zip.file("word/document.xml");
  if (!doc) return { format: "unknown", mode: null, reason: "a zip archive without word/document.xml is not a Word document", facts: {} };

  const settings = zip.file("word/settings.xml")?.asText() ?? "";
  const protection = settings.match(/<w:documentProtection\b[^>]*>/)?.[0];
  const enforced = Boolean(protection && /w:enforcement="(1|true|on)"/.test(protection));
  const xml = doc.asText();
  const facts = {
    contentControls: count(xml, /<w:sdt\b/g),
    legacyFormFields: count(xml, /<w:ffData\b/g),
    protected: enforced,
  };
  if (enforced) {
    return {
      format: "docx", mode: "B", facts,
      reason: "the document is protected (w:documentProtection is enforced). Protection is never removed: reconstruct from the official form as the specification",
    };
  }
  return { format: "docx", mode: "A-docx", facts, reason: "official Word source: populate in place" };
}

function classifyPdf(buf: Buffer): Classification {
  const s = buf.toString("latin1");
  const facts = {
    encrypted: /\/Encrypt\b/.test(s),
    acroForm: /\/AcroForm\b/.test(s),
    xfa: /\/XFA\b/.test(s),
    widgets: count(s, /\/Subtype\s*\/Widget\b/g),
    objectStreams: /\/Type\s*\/ObjStm\b/.test(s),
    producer: s.match(/\/Producer\s*\(([^)]{0,120})\)/)?.[1] ?? "",
  };
  if (facts.encrypted) {
    return { format: "pdf", mode: "B", facts, reason: "secured (encrypted) PDF. Security is never removed: reconstruct from the official form as the specification" };
  }
  if (facts.xfa) return { format: "pdf", mode: "B", facts, reason: "XFA form: no AcroForm fields to fill in place" };
  if (facts.acroForm) return { format: "pdf", mode: "A-pdf", facts, reason: "fillable, unencrypted AcroForm PDF: fill its fields in place" };
  if (facts.objectStreams) {
    return { format: "pdf", mode: null, facts, reason: "compressed object streams can hide the document catalog; a PDF parser is needed to rule out form fields" };
  }
  return { format: "pdf", mode: "B", facts, reason: "flat PDF: no AcroForm, no XFA, no widget annotations. Use the .docx if the court publishes one; otherwise reconstruct" };
}

export function classifyForm(buf: Buffer): Classification {
  if (buf.subarray(0, 4).toString("latin1") === "PK\u0003\u0004") return classifyDocx(buf);
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return classifyPdf(buf);
  return { format: "unknown", mode: null, reason: "neither a .docx nor a PDF", facts: {} };
}
