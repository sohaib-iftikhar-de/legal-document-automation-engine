/**
 * Run-time pipeline for one form:
 *   validate matter -> does the form apply -> decide attachments -> assemble -> render
 *   -> validate output -> receipt
 *
 * Deterministic: the same matter and form revision always produce the same bytes.
 * Every refusal names exactly what is wrong.
 */
import { randomUUID } from "node:crypto";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { ENGINE_VERSION, type BuildRecord } from "../build/tagger.js";
import { parseMatter, type Matter } from "../domain/matter.js";
import { TableOverflow, type FormDef } from "../forms/types.js";
import { loadDocx, norm, paraText, els, sha256, zipToBuffer } from "../ooxml.js";
import { assemble } from "./assemble.js";
import { validate, type Verdict } from "./validate.js";

/**
 * Placeholder for a fill-in line with no value. After rendering, the run that holds it gets
 * back the underlined tab it replaced, so the blank looks exactly like the official form's.
 */
export const EMPTY_LINE = "\u2063BLANK_LINE\u2063";

export class Refusal extends Error {
  constructor(public code: string, message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

export interface Receipt {
  receiptId: string;
  formId: string;
  formNumber: string;
  revision: string;
  matterId: string;            // an identifier, deliberately not a party's name
  engineVersion: string;
  sourceSha256: string;
  taggedSha256: string;
  outputSha256: string;
  attachmentsKept: string[];
  attachmentsRemoved: string[];
  assemblyOverride: string | null;   // a rule that kept every attachment, e.g. "protection-order"
  validation: Verdict[];
  planSteps: number;
  renderedFields: number;
  generatedAt: string;
}

export function checkMatter(input: unknown): Matter {
  const r = parseMatter(input);
  if (r.ok) return r.value;
  const missing = r.issues.some((i) => i.problem === "missing");
  throw new Refusal(missing ? "MATTER_INCOMPLETE" : "MATTER_INVALID", `${r.issues.length} problem(s) in the matter record`, 422, r.issues);
}

export function checkApplies(def: FormDef, m: Matter): void {
  const a = def.applies(m);
  if (a !== true) throw new Refusal("FORM_NOT_APPLICABLE", `${def.plan.formNumber}: ${a}`, 422);
}

/** Dry run: what would be assembled, without producing a document. */
export function preview(def: FormDef, m: Matter) {
  checkApplies(def, m);
  const include = def.include(m);
  return {
    formId: def.plan.formId,
    formNumber: def.plan.formNumber,
    assemblyOverride: def.override?.(m) ?? null,
    attachments: def.attachments.map((a) => ({ key: a.key, title: a.heading, included: Boolean(include[a.key]) })),
  };
}

export function generate(def: FormDef, m: Matter, form: { source: Buffer; tagged: Buffer; record: BuildRecord }): { document: Buffer; receipt: Receipt } {
  checkApplies(def, m);
  const override = def.override?.(m) ?? null;
  const assembled = assemble(form.tagged, def.attachments, def.include(m));

  let ctx: Record<string, string>;
  try {
    ctx = def.context(m, form.record.tableCapacity);
  } catch (e) {
    if (e instanceof TableOverflow) throw new Refusal("TABLE_OVERFLOW", `${e.message}; list the rest on an attachment page`, 422, { table: e.table, rows: e.rows, capacity: e.capacity });
    throw e;
  }

  // A fill-in line with no value (e.g. the case number before the clerk assigns one) must
  // stay visible as a blank line for a person to fill in, not vanish.
  const blankTags = new Set(form.record.fields.filter((f) => f.kind === "blank").map((f) => f.tag));
  for (const t of blankTags) if (ctx[t] === "") ctx[t] = EMPTY_LINE;

  // tags that survived assembly are the ones rendered (a removed attachment's are gone)
  const live = els(loadDocx(assembled.doc).xml, "p").map((p) => norm(paraText(p))).join("\n");
  const renderedFields = (live.match(/\{[a-z0-9_]+\}/g) ?? []).length;

  const unresolved: string[] = [];
  const doc = new Docxtemplater(new PizZip(assembled.doc), {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: (part) => { unresolved.push(String((part as { value?: string }).value)); return ""; },
  });
  doc.render(ctx);
  if (unresolved.length) {
    // never print a blank where a value was expected
    throw new Refusal("UNRESOLVED_VALUES", `no value for ${unresolved.length} field(s)`, 500, { tags: unresolved });
  }
  const zip = doc.getZip();
  const xml = zip.file("word/document.xml")!.asText();
  zip.file("word/document.xml", xml.replace(/<w:t(?: [^>]*)?>\u2063BLANK_LINE\u2063<\/w:t>/g, "<w:tab/>"));
  const output = zipToBuffer(zip);

  const verdicts = validate(output, form.source, def, assembled.removed, { keepAll: override !== null });
  const failed = verdicts.filter((v) => !v.ok);
  if (failed.length) throw new Refusal("VALIDATION_FAILED", "generated document failed validation", 500, failed);

  return {
    document: output,
    receipt: {
      receiptId: randomUUID(),
      formId: def.plan.formId,
      formNumber: def.plan.formNumber,
      revision: form.record.revision,
      matterId: m.matterId,
      engineVersion: ENGINE_VERSION,
      sourceSha256: form.record.sourceSha256,
      taggedSha256: form.record.taggedSha256,
      outputSha256: sha256(output),
      attachmentsKept: assembled.kept,
      attachmentsRemoved: assembled.removed,
      assemblyOverride: override,
      validation: verdicts,
      planSteps: form.record.planSteps,
      renderedFields,
      generatedAt: new Date().toISOString(),
    },
  };
}
