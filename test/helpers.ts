import { readFileSync } from "node:fs";
import PizZip from "pizzip";
import { tag } from "../src/build/tagger.js";
import { CATALOG } from "../src/forms/catalog.js";
import type { FormDef } from "../src/forms/types.js";
import { els, loadDocx, norm, paraText, zipToBuffer } from "../src/ooxml.js";

export const FIXTURES = [
  "petitioner-no-children-king",
  "petitioner-children-residential-snohomish",
  "petitioner-limitations-supervised-pierce",
  "respondent-limited-schedule-benton",
  "petitioner-all-attachments-kittitas",
] as const;

export const loadMatter = (name: string) => JSON.parse(readFileSync(`fixtures/matters/${name}.json`, "utf8"));

const cache = new Map<string, ReturnType<typeof buildNow>>();
function buildNow(formId: string) {
  const def = CATALOG[formId];
  const source = readFileSync(def.plan.source);
  const { tagged, record } = tag(source, def.plan);
  return { def, source, tagged, record };
}

/** Build each official form once per test file (tagging is deterministic). */
export function built(formId: string) {
  if (!cache.has(formId)) cache.set(formId, buildNow(formId));
  return cache.get(formId)!;
}

/** Copy of a form definition with a different plan (for sabotage tests). */
export const withPlan = (def: FormDef, plan: Partial<FormDef["plan"]>): FormDef => ({ ...def, plan: { ...def.plan, ...plan } });

/** Edit a part of a .docx as text. */
export function editPart(docx: Buffer, part: string, edit: (xml: string) => string): Buffer {
  const zip = new PizZip(docx);
  zip.file(part, edit(zip.file(part)!.asText()));
  return zipToBuffer(zip);
}

/**
 * Replace visible text in a part even when Word has split it across runs
 * ("(0" "9" "/202" "6" ")"): the replacement goes into the first <w:t> touched and the
 * rest of the matched characters are removed from the following ones.
 */
export function replaceVisibleText(xml: string, from: string, to: string, all = true): string {
  for (;;) {
    const nodes = [...xml.matchAll(/(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g)];
    const joined = nodes.map((n) => n[2]).join("");
    const at = joined.indexOf(from);
    if (at < 0) return xml;
    let pos = 0, left = from.length, out = "", last = 0, written = false;
    for (const n of nodes) {
      const text = n[2], start = pos, end = pos + text.length;
      pos = end;
      let next = text;
      if (left > 0 && end > at && start < at + from.length) {
        const a = Math.max(at - start, 0), b = Math.min(at + from.length - start, text.length);
        next = text.slice(0, a) + (written ? "" : to) + text.slice(b);
        written = true;
        left -= b - a;
      }
      out += xml.slice(last, n.index!) + n[1] + next + n[3];
      last = n.index! + n[0].length;
    }
    xml = out + xml.slice(last);
    if (!all) return xml;
  }
}

/** Simulates the court publishing a new revision: every footer's "(MM/YYYY)" changes. */
export function reviseFooters(source: Buffer, from: string, to: string, only?: string): Buffer {
  const zip = new PizZip(source);
  for (const name of Object.keys(zip.files).filter((n) => /^word\/footer\d*\.xml$/.test(n) && (!only || n === only))) {
    zip.file(name, replaceVisibleText(zip.file(name)!.asText(), `(${from})`, `(${to})`));
  }
  return zipToBuffer(zip);
}

/** All paragraph text of a document, normalised, one paragraph per line. */
export const docText = (docx: Buffer) => els(loadDocx(docx).xml, "p").map((p) => norm(paraText(p)));

/** The paragraph that starts with `start` (must be exactly one). */
export function para(docx: Buffer, start: string): string {
  const hits = docText(docx).filter((t) => t.startsWith(norm(start)));
  if (hits.length !== 1) throw new Error(`"${start}" matched ${hits.length} paragraphs`);
  return hits[0];
}

export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
