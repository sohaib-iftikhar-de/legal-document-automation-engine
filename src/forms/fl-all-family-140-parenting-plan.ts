/**
 * FL All Family 140 · Parenting Plan · Mandatory Form (07/2025)
 *
 * A composite document: the main plan (sections 1–12) plus Attachments A (Limitations),
 * B (Sex Offense or Sexual Abuse of a Child), C (Supervised Visitation Rules) and
 * R (Parenting Time Schedule). The engine decides which attachments exist, from the
 * attorney's findings, and fills the caption and the derived boxes. The schedule itself,
 * decision-making and every limitation detail are the attorney's: never automated.
 */
import { assemblyOverride, attachments, attachmentsApply, fullName, petitioner, respondent } from "../domain/derivations.js";
import { childrenSlots, tick, type FormDef } from "./types.js";

const A_3A = "A parent, or person living with a parent, has one or more of these problems. (Complete Attachment A.)";
const A_3B = "A parent has one or more of these problems. (Complete Attachment A.)";
const AB_3C = "A parent, or person living with a parent, has one or more of these problems. (Complete Attachments A and B.)";
const R_5 = "Residential Schedule as described in Attachment R.";

export const parentingPlan: FormDef = {
  plan: {
    formId: "fl_all_family_140",
    formNumber: "FL All Family 140",
    title: "Parenting Plan",
    revision: "2025-07",
    source: "forms/source/FL All Family 140 Parenting Plan 2025.07.docx",
    steps: [
      // caption
      { kind: "blank", cls: "DATA", source: "county", anchor: { text: "Superior Court of Washington, County of" }, tag: "county" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "Petitioner/s (person/s who started this case):" }, tag: "petitioner_name" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "And Respondent/s (other party/parties):" }, tag: "respondent_name" },
      { kind: "blank", cls: "DATA", source: "caseNumber (blank until the clerk assigns one)", anchor: { text: "No.", nextText: "Parenting Plan" }, tag: "case_number" },
      // 1. type of plan: one field, so "Proposal" and "Court order" can never both be ticked
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.type", anchor: { startsWith: "[ ]\tProposal (request) by a parent" }, label: "Proposal (request)", tag: "chk_proposal" },
      { kind: "blank", cls: "DATA", source: "parties.client (the proposing parent)", anchor: { startsWith: "[ ]\tProposal (request) by a parent" }, tag: "proposed_by" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.type", anchor: { startsWith: "[ ]\tCourt order signed by a judge or commissioner." }, label: "Court order", tag: "chk_court_order" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.type", anchor: { text: "[ ]\tTemporary order. (PPT)" }, label: "Temporary order.", tag: "chk_temporary" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.type", anchor: { text: "[ ]\tFinal order. (PP)" }, label: "Final order.", tag: "chk_final" },
      // 2. children
      { kind: "numberedSlots", cls: "DATA", source: "children[].name, children[].age", header: ["Child’s name", "Age"], prefix: "child" },
      // 3. limitation findings (RCW 26.09.191 / .192): the attorney's findings, transcribed
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.abandonmentAbuseOrDomesticViolence", anchor: { startsWith: "[ ]\tNeither parent (or person living with a parent) has any of these problems. (Skip to 3.b.)" }, label: "Neither parent", tag: "chk_3a_no" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.abandonmentAbuseOrDomesticViolence", anchor: { text: `[ ]\t${A_3A}` }, label: "A parent", tag: "chk_3a_yes" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.otherProblems", anchor: { startsWith: "[ ]\tNeither parent has any of these problems. (Skip to 3.c.)" }, label: "Neither parent", tag: "chk_3b_no" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.otherProblems", anchor: { text: `[ ]\t${A_3B}` }, label: "A parent", tag: "chk_3b_yes" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.sexOffenseOrAbuse", anchor: { startsWith: "[ ]\tNeither parent (or person living with a parent) has any of these problems. (Skip to 4.)" }, label: "Neither parent", tag: "chk_3c_no" },
      { kind: "checkbox", cls: "DATA", source: "parentingPlan.findings.sexOffenseOrAbuse", anchor: { text: `[ ]\t${AB_3C}` }, label: "A parent", tag: "chk_3c_yes" },
      // 5. which attachment holds the parenting time: DERIVED from the same rule as assembly
      { kind: "checkbox", cls: "DERIVED", source: "attachmentsApply().R", anchor: { text: `[ ]\t${R_5}` }, label: "Residential Schedule", tag: "chk_5_residential" },
      { kind: "checkbox", cls: "DERIVED", source: "parentingPlan.parentingTime.schedule = limited", anchor: { startsWith: "[ ]\tNo contact or limited schedule only." }, label: "No contact or limited schedule only.", tag: "chk_5_limited" },
      { kind: "blank", cls: "DERIVED", source: "parentingPlan.parentingTime.childrenLiveWith -> party name", anchor: { startsWith: "[ ]\tNo contact or limited schedule only." }, tag: "children_live_with" },
    ],
  },
  attachments: [
    { key: "A", heading: "Attachment A: Limitations", footerLabel: "Attachment A:", listedBy: [A_3A, A_3B, AB_3C] },
    { key: "B", heading: "Attachment B: Sex Offense or Sexual Abuse of a Child", footerLabel: "Attachment B:", listedBy: [AB_3C] },
    { key: "C", heading: "Attachment C: Supervised Visitation Rules", footerLabel: "Attachment C:", listedBy: [] },
    { key: "R", heading: "Attachment R: Parenting Time Schedule (Residential Provisions)", footerLabel: "Attachment R:", listedBy: [R_5] },
  ],
  applies: (m) => m.children.length > 0 || "no dependent children: a Parenting Plan does not apply",
  include: attachments,
  override: assemblyOverride,
  context: (m, cap) => {
    const pp = m.parentingPlan!;
    const f = pp.findings;
    const att = attachmentsApply(m);                    // the SAME rule assembly uses (assembly may keep more under an override)
    const liveWith = pp.parentingTime.schedule === "limited"
      ? fullName(pp.parentingTime.childrenLiveWith === "petitioner" ? petitioner(m) : respondent(m))
      : "";
    return {
      county: m.county,
      petitioner_name: fullName(petitioner(m)),
      respondent_name: fullName(respondent(m)),
      case_number: m.caseNumber ?? "",
      chk_proposal: tick(pp.type === "proposal"),
      proposed_by: pp.type === "proposal" ? fullName(m.parties.client) : "",
      chk_court_order: tick(pp.type !== "proposal"),
      chk_temporary: tick(pp.type === "temporary"),
      chk_final: tick(pp.type === "final"),
      ...childrenSlots(m, cap.child ?? 0),
      chk_3a_no: tick(!f.abandonmentAbuseOrDomesticViolence),
      chk_3a_yes: tick(f.abandonmentAbuseOrDomesticViolence),
      chk_3b_no: tick(!f.otherProblems),
      chk_3b_yes: tick(f.otherProblems),
      chk_3c_no: tick(!f.sexOffenseOrAbuse),
      chk_3c_yes: tick(f.sexOffenseOrAbuse),
      chk_5_residential: tick(att.R),
      chk_5_limited: tick(!att.R),
      children_live_with: liveWith,
    };
  },
  manual: [
    { cls: "ATTORNEY", field: "4 Custodian", why: "designation is a legal decision" },
    { cls: "ATTORNEY", field: "5 'Contact with the other parent is described in Attachment A / B'", why: "which attachment governs contact is the attorney's choice" },
    { cls: "ATTORNEY", field: "6–10 Decision-making, dispute resolution, transportation, moving, other", why: "negotiated or ordered terms" },
    { cls: "ATTORNEY", field: "Attachments A, B, C, R: every field inside them", why: "limitations, supervision rules and the schedule are legal judgment; the engine only decides which attachments exist" },
    { cls: "ATTORNEY", field: "1 'This final parenting plan changes the last final parenting plan'", why: "depends on case history the attorney confirms" },
    { cls: "ATTORNEY", field: "11 Proposal signature", why: "signed by a person" },
    { cls: "COURT", field: "12 Court Order findings and signature", why: "made by the judge or commissioner" },
  ],
};
