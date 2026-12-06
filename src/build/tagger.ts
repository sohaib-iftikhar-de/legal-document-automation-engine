/**
 * Build-time: turn an official court form (.docx, unmodified) into a tagged template.
 *
 *   0. CLASSIFY  the source must be an unprotected official .docx (rendering mode A-docx)
 *   1. REVISION  every footer that prints a revision must say the plan's revision
 *   2. RESOLVE   every step against the pristine form; each anchor must match exactly one
 *                paragraph, each checkbox label exactly one box (resolving after edits could
 *                hide an ambiguity)
 *   3. APPLY     the edits, keeping the form's own run formatting
 *   4. VERIFY    every planned tag appears exactly once and nothing else was introduced
 * Any failure throws; a half-tagged form is never returned.
 */
import type { Element } from "@xmldom/xmldom";
import {
  allFooters, els, kids, loadDocx, newRun, newTextNode, norm, paraText, replaceSpan, runsOf, saveDocx,
  segments, segText, sha256, isUnderlined, type Segment,
} from "../ooxml.js";
import { classifyForm, type RenderingMode } from "./classify.js";
import type { Anchor, Plan, Step } from "./plan.js";

export const ENGINE_VERSION = "1.0.0";

export class BuildError extends Error {
  constructor(public code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export interface TaggedField {
  tag: string;
  cls: Step["cls"];
  source: string;
  kind: Step["kind"];
  where: string;        // the text a person sees around the field
}

export interface BuildRecord {
  formId: string;
  formNumber: string;
  revision: string;
  renderingMode: RenderingMode;
  engineVersion: string;
  sourceSha256: string;
  taggedSha256: string;
  planSteps: number;
  tags: string[];
  fields: TaggedField[];
  tableCapacity: Record<string, number>;
}

// ------------------------------------------------------------------ anchors

interface Para { el: Element; text: string }

function nearest(paras: Para[], i: number, dir: -1 | 1): string | undefined {
  for (let j = i + dir; j >= 0 && j < paras.length; j += dir) if (paras[j].text) return paras[j].text;
  return undefined;
}

function matches(paras: Para[], i: number, a: Anchor): boolean {
  const t = paras[i].text;
  if (a.text !== undefined && t !== norm(a.text)) return false;
  if (a.startsWith !== undefined && !t.startsWith(norm(a.startsWith))) return false;
  if (a.prevText !== undefined && !(nearest(paras, i, -1) ?? "").startsWith(norm(a.prevText))) return false;
  if (a.nextText !== undefined && !(nearest(paras, i, 1) ?? "").startsWith(norm(a.nextText))) return false;
  return true;
}

const describe = (a: Anchor) =>
  [a.text !== undefined ? `text="${a.text}"` : "", a.startsWith ? `startsWith="${a.startsWith}"` : "",
   a.prevText ? `prevText="${a.prevText}"` : "", a.nextText ? `nextText="${a.nextText}"` : ""].filter(Boolean).join(" ");

function resolve(paras: Para[], a: Anchor, label: string, eligible: (p: Para) => boolean = () => true): Para {
  if (a.text === undefined && a.startsWith === undefined) throw new BuildError("ANCHOR_INVALID", `${label}: anchor needs text or startsWith`);
  const hits = paras.filter((p, i) => eligible(p) && matches(paras, i, a));
  if (hits.length === 0) throw new BuildError("ANCHOR_NOT_FOUND", `${label}: nothing matches ${describe(a)}`);
  if (hits.length > 1) throw new BuildError("ANCHOR_AMBIGUOUS", `${label}: ${hits.length} paragraphs match ${describe(a)}; add prevText/nextText`);
  return hits[0];
}

// ------------------------------------------------------------------ field finders

/** Fill-in lines: maximal runs of underlined tabs. */
function blankGroups(segs: Segment[]): Segment[][] {
  const groups: Segment[][] = [];
  let cur: Segment[] = [];
  for (const s of segs) {
    if (s.kind === "tab" && isUnderlined(s.run)) cur.push(s);
    else if (s.kind === "text" && !s.text.trim() && isUnderlined(s.run) && cur.length) cur.push(s);
    else { if (cur.length) groups.push(cur); cur = []; }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

const BOX = /\[[  ]{1,3}\]/g;
const BOUNDARY = /^($|[\s.,:;()–—-])/;

/** The box whose label (text after it) starts with `label` at a word boundary. */
function findBox(text: string, label: string): { start: number; end: number }[] {
  const want = norm(label);
  const out: { start: number; end: number }[] = [];
  for (const m of text.matchAll(BOX)) {
    const after = norm(text.slice(m.index! + m[0].length).split(/\[[  ]{1,3}\]/)[0]);
    if (after.startsWith(want) && BOUNDARY.test(after.slice(want.length))) out.push({ start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

const tagText = (tag: string) => `{${tag}}`;

// ------------------------------------------------------------------ revision

export function formRevisionCheck(source: Buffer, revision: string): void {
  const [y, m] = revision.split("-");
  const expected = `(${m}/${y})`;
  const footers = allFooters(loadDocx(source).zip);
  const printed = footers.flatMap((f) => [...f.text.matchAll(/\((\d{2})\/(\d{4})\)/g)].map((x) => x[0]));
  if (!footers.some((f) => f.text.includes(`Mandatory Form ${expected}`))) {
    throw new BuildError("REVISION_MISMATCH", `plan is for ${expected}; form footer says ${printed[0] ?? "nothing"}`);
  }
  const other = printed.filter((p) => p !== expected);
  if (other.length) throw new BuildError("REVISION_MISMATCH", `footers disagree: expected ${expected}, also found ${[...new Set(other)].join(", ")}`);
}

// ------------------------------------------------------------------ the tagger

export function tag(source: Buffer, plan: Plan): { tagged: Buffer; record: BuildRecord } {
  const cls = classifyForm(source);
  if (cls.mode !== "A-docx") throw new BuildError("SOURCE_NOT_FILLABLE_IN_PLACE", `${plan.formNumber}: ${cls.reason}`);
  formRevisionCheck(source, plan.revision);

  const d = loadDocx(source);
  const paras: Para[] = els(d.xml, "p").map((el) => ({ el, text: norm(paraText(el)) }));
  const actions: (() => void)[] = [];
  const fields: TaggedField[] = [];
  const tableCapacity: Record<string, number> = {};
  const claimed = new Map<string, string>();      // "paragraph#field" -> step label
  const claim = (el: Element, field: string, label: string) => {
    const key = `${paras.findIndex((p) => p.el === el)}#${field}`;
    if (claimed.has(key)) throw new BuildError("ANCHOR_REUSED", `${label}: ${field} already used by ${claimed.get(key)}`);
    claimed.set(key, label);
  };

  plan.steps.forEach((s, i) => {
    const label = `step ${i + 1} (${s.kind}${"tag" in s ? ` ${s.tag}` : ""})`;
    const field = (tag: string, where: string) => fields.push({ tag, cls: s.cls, source: s.source, kind: s.kind, where });

    if (s.kind === "blank") {
      const idx = s.index ?? 0;
      // only paragraphs that actually hold that many fill-in lines are candidates
      const p = resolve(paras, s.anchor, label, (c) => blankGroups(segments(c.el)).length > idx);
      const groups = blankGroups(segments(p.el));
      claim(p.el, `blank${idx}`, label);
      // The value takes the place of the line's first underlined tab: it keeps the underline
      // and sits on the line, instead of being pushed along by a tab that runs to the margin.
      const first = groups[idx][0];
      actions.push(() => first.run.replaceChild(newTextNode(d.xml, tagText(s.tag)), first.node));
      field(s.tag, p.text);
    } else if (s.kind === "checkbox") {
      const p = resolve(paras, s.anchor, label);
      const text = segText(segments(p.el));
      const boxes = findBox(text, s.label);
      if (boxes.length !== 1) throw new BuildError(boxes.length ? "CHECKBOX_AMBIGUOUS" : "CHECKBOX_NOT_FOUND", `${label}: ${boxes.length} box(es) labelled "${s.label}" in "${p.text.slice(0, 80)}"`);
      claim(p.el, `box@${boxes[0].start}`, label);
      actions.push(() => {
        // re-find on the live paragraph: earlier edits in the same paragraph shift offsets
        const live = findBox(segText(segments(p.el)), s.label);
        replaceSpan(p.el, live[0].start, live[0].end, `[${tagText(s.tag)}]`);
      });
      field(s.tag, `[ ] ${s.label}`);
    } else if (s.kind === "underscore") {
      const p = resolve(paras, s.anchor, label);
      const idx = s.index ?? 0;
      const all = [...segText(segments(p.el)).matchAll(/_{4,}/g)];
      if (!all[idx]) throw new BuildError("BLANK_NOT_FOUND", `${label}: no underscore line #${idx + 1}`);
      claim(p.el, `us${idx}`, label);
      actions.push(() => {
        const live = [...segText(segments(p.el)).matchAll(/_{4,}/g)];
        replaceSpan(p.el, live[0].index!, live[0].index! + live[0][0].length, tagText(s.tag));
      });
      field(s.tag, p.text);
    } else if (s.kind === "append") {
      const p = resolve(paras, s.anchor, label);
      claim(p.el, "append", label);
      const last = [...runsOf(p.el)].reverse().find((r) => kids(r, "t").length);
      const sep = /\s$/.test(paraText(p.el)) ? "" : " ";
      actions.push(() => p.el.appendChild(newRun(p.el, sep + tagText(s.tag), last)));
      field(s.tag, p.text);
    } else if (s.kind === "emptyPara") {
      // the anchor is the LABEL (unique); the target is the paragraph directly under it, which must be empty
      const labelPara = resolve(paras, s.anchor, label);
      const next = paras[paras.indexOf(labelPara) + 1];
      if (!next || next.text !== "") throw new BuildError("EMPTY_LINE_NOT_FOUND", `${label}: the paragraph under "${labelPara.text.slice(0, 60)}" is not empty`);
      claim(next.el, "empty", label);
      actions.push(() => next.el.appendChild(newRun(next.el, tagText(s.tag))));
      field(s.tag, `(line under "${labelPara.text.slice(0, 60)}")`);
    } else {
      // bounded table: data rows contain cells labelled "1.", "2.", … with the age in the next cell
      const want = s.header.map(norm);
      const tables = els(d.xml, "tbl").filter((t) => {
        const first = kids(t, "tr")[0];
        const cells = first ? kids(first, "tc").map((tc) => norm(kids(tc, "p").map(paraText).join(" "))) : [];
        return want.every((h, k) => (cells[k] ?? "").startsWith(h));
      });
      if (tables.length !== 1) throw new BuildError(tables.length ? "ANCHOR_AMBIGUOUS" : "ANCHOR_NOT_FOUND", `${label}: table with header ${JSON.stringify(s.header)} found ${tables.length} times`);
      const slots: { n: number; name: Element; age: Element }[] = [];
      for (const tr of kids(tables[0], "tr").slice(1)) {
        const cells = kids(tr, "tc");
        const text = (tc: Element) => norm(kids(tc, "p").map(paraText).join(" "));
        cells.forEach((tc, k) => {
          const m = text(tc).match(/^(\d+)\.$/);
          if (!m) return;
          // the empty cells that belong to this slot: up to the next numbered cell
          const empties: Element[] = [];
          for (let j = k + 1; j < cells.length && !/^\d+\.$/.test(text(cells[j])); j++) {
            if (text(cells[j])) throw new BuildError("SLOT_SHAPE", `${label}: slot ${m[1]} has a non-empty cell "${text(cells[j]).slice(0, 30)}"`);
            empties.push(cells[j]);
          }
          // two shapes occur on the official forms:
          //   "1. ____ | __"    number and name share a cell, then the age cell   (FL All Family 140)
          //   "1. | ____ | __"  a narrow number cell, a name cell, an age cell     (FL Divorce 201)
          const [nameCell, ageCell] = empties.length === 1 ? [tc, empties[0]] : empties.length === 2 ? [empties[0], empties[1]] : [];
          if (!nameCell || !ageCell) throw new BuildError("SLOT_SHAPE", `${label}: slot ${m[1]} has ${empties.length} empty cells; expected a name and an age cell`);
          slots.push({ n: Number(m[1]), name: kids(nameCell, "p")[0], age: kids(ageCell, "p")[0] });
        });
      }
      slots.sort((a, b) => a.n - b.n);
      if (!slots.length || slots.some((x, k) => x.n !== k + 1)) throw new BuildError("SLOT_SHAPE", `${label}: slots are not numbered 1..n`);
      tableCapacity[s.prefix] = slots.length;
      for (const slot of slots) {
        const nameRun = [...runsOf(slot.name)].reverse().find((r) => kids(r, "t").length);
        actions.push(() => {
          const own = norm(paraText(slot.name)) !== "";       // the number shares this cell: keep a space after "1."
          slot.name.appendChild(newRun(slot.name, `${own ? " " : ""}${tagText(`${s.prefix}_${slot.n}_name`)}`, nameRun));
          slot.age.appendChild(newRun(slot.age, tagText(`${s.prefix}_${slot.n}_age`), nameRun));
        });
        field(`${s.prefix}_${slot.n}_name`, `${s.header[0]} ${slot.n}.`);
        field(`${s.prefix}_${slot.n}_age`, `${s.header[1]} ${slot.n}.`);
      }
    }
  });

  actions.forEach((a) => a());

  const expected = fields.map((f) => f.tag);
  const text = els(d.xml, "p").map(paraText).join("\n");
  const found = [...text.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]);
  const notOnce = expected.filter((t) => found.filter((f) => f === t).length !== 1);
  const extra = found.filter((f) => !expected.includes(f));
  if (notOnce.length || extra.length || new Set(expected).size !== expected.length) {
    throw new BuildError("TAG_VERIFICATION", `not exactly once: ${notOnce.join(", ") || "-"}; unexpected: ${extra.join(", ") || "-"}`);
  }

  const tagged = saveDocx(d);
  return {
    tagged,
    record: {
      formId: plan.formId,
      formNumber: plan.formNumber,
      revision: plan.revision,
      renderingMode: cls.mode,
      engineVersion: ENGINE_VERSION,
      sourceSha256: sha256(source),
      taggedSha256: sha256(tagged),
      planSteps: plan.steps.length,
      tags: expected,
      fields,
      tableCapacity,
    },
  };
}
