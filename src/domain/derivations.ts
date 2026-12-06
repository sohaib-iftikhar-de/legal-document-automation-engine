/**
 * ONE function per legal fact. Anything that depends on "is Attachment A part of this
 * plan?" (the assembly step that keeps or removes it AND the section 3 box that says
 * "Complete Attachment A") reads from here, so a document cannot contradict itself.
 *
 * These encode instructions printed on the forms themselves; they do not make legal
 * decisions. The findings are an attorney's input, never inferred.
 */
import type { Matter } from "./matter.js";

type Party = Matter["parties"]["client"];

export function petitioner(m: Matter): Party {
  return m.representation.firmRepresents === "petitioner" ? m.parties.client : m.parties.otherParty;
}

export function respondent(m: Matter): Party {
  return m.representation.firmRepresents === "petitioner" ? m.parties.otherParty : m.parties.client;
}

export const fullName = (p: Party) => [p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ");

export type AttachmentKey = "A" | "B" | "C" | "R";

/**
 * Which FL All Family 140 attachments APPLY, from the form's own instructions:
 *   A  any limitation in 3.a, 3.b or 3.c ("Complete Attachment A")
 *   B  3.c sex offense / sexual abuse finding ("Complete Attachments A and B")
 *   C  supervised visitation (only with a limitation: the form removes C when none apply)
 *   R  residential schedule, unless parenting time is limited and described in A or B
 *
 * The section 3 and section 5 boxes read from this. Whether an attachment is KEPT in the
 * document is `attachments()`, which is the same answer unless an override applies.
 */
export function attachmentsApply(m: Matter): Record<AttachmentKey, boolean> {
  const pp = m.parentingPlan;
  if (!pp) return { A: false, B: false, C: false, R: false };
  const f = pp.findings;
  return {
    A: f.abandonmentAbuseOrDomesticViolence || f.otherProblems || f.sexOffenseOrAbuse,
    B: f.sexOffenseOrAbuse,
    C: pp.supervisedVisitation,
    R: pp.parentingTime.schedule === "residential",
  };
}

export type AssemblyOverride = "protection-order";

/**
 * In a protection-order proceeding the parenting plan is filed whole: "We can't condense
 * and remove anything" (practitioner guidance). Nothing is removed, whatever the findings say.
 */
export function assemblyOverride(m: Matter): AssemblyOverride | null {
  return m.parentingPlan?.protectionOrderProceeding ? "protection-order" : null;
}

/** Which attachments assembly KEEPS: those that apply, or all of them under an override. */
export function attachments(m: Matter): Record<AttachmentKey, boolean> {
  if (m.parentingPlan && assemblyOverride(m)) return { A: true, B: true, C: true, R: true };
  return attachmentsApply(m);
}

export function hasPersonalJurisdiction(m: Matter): boolean {
  return Object.values(m.personalJurisdiction).some(Boolean);
}

export const FORM_IDS = { summons: "fl_divorce_200", petition: "fl_divorce_201", parentingPlan: "fl_all_family_140" } as const;

/** Which forms this firm files for this matter (the "form set"). */
export function formSet(m: Matter): { formId: string; reason: string }[] {
  const out: { formId: string; reason: string }[] = [];
  if (m.representation.firmRepresents === "petitioner") {
    out.push({ formId: FORM_IDS.summons, reason: "petitioner starts a dissolution: Summons" });
    out.push({ formId: FORM_IDS.petition, reason: "petitioner starts a dissolution: Petition for Divorce" });
  }
  if (m.children.length) out.push({ formId: FORM_IDS.parentingPlan, reason: `${m.children.length} dependent child(ren): Parenting Plan` });
  return out;
}

/** US court date style used on Washington forms. */
export function courtDate(iso: string): string {
  const [y, mo, d] = iso.split("-");
  return `${mo}/${d}/${y}`;
}

export function attorneyLine(m: Matter): string {
  const a = m.representation.attorney;
  return `${a.name}, WSBA No. ${a.wsbaNumber}`;
}

export function attorneyAddress(m: Matter): string {
  const a = m.representation.attorney;
  return [a.firm, a.address.line2 ? `${a.address.line1}, ${a.address.line2}` : a.address.line1, `${a.address.city}, ${a.address.state} ${a.address.zip}`]
    .join("\n");
}
