import type { Plan } from "../build/plan.js";
import type { AttachmentKey } from "../domain/derivations.js";
import type { Matter } from "../domain/matter.js";

/** A removable attachment: a run of Word sections that starts with a heading and carries its own footer. */
export interface AttachmentDef {
  key: AttachmentKey;
  heading: string;          // first paragraph of the attachment (normalised text starts with this)
  footerLabel: string;      // text in the attachment's own footer, e.g. "Attachment A:"
  listedBy: string[];       // main-body checkbox labels that say this attachment applies
}

export class TableOverflow extends Error {
  constructor(public table: string, public rows: number, public capacity: number) {
    super(`${table}: ${rows} rows needed, the form holds ${capacity}`);
  }
}

export class NotApplicable extends Error {}

export interface FormDef {
  plan: Plan;
  attachments: AttachmentDef[];
  /** Refuse to produce a form the firm would not file for this matter. */
  applies: (m: Matter) => true | string;
  /** Which attachments assembly keeps. */
  include: (m: Matter) => Partial<Record<AttachmentKey, boolean>>;
  /** A rule that keeps every attachment whatever the findings say (e.g. a protection-order proceeding). */
  override?: (m: Matter) => string | null;
  context: (m: Matter, capacity: Record<string, number>) => Record<string, string>;
  /** Fields on the form deliberately NOT automated, by class, for the field contract. */
  manual: { cls: "ATTORNEY" | "COURT" | "GAP"; field: string; why: string }[];
}

export const tick = (on: boolean) => (on ? "X" : "  ");

export function childrenSlots(m: Matter, capacity: number, prefix = "child"): Record<string, string> {
  if (m.children.length > capacity) throw new TableOverflow("children", m.children.length, capacity);
  const out: Record<string, string> = {};
  for (let i = 1; i <= capacity; i++) {
    const c = m.children[i - 1];
    out[`${prefix}_${i}_name`] = c?.name ?? "";
    out[`${prefix}_${i}_age`] = c ? String(c.age) : "";
  }
  return out;
}
