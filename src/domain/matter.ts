/**
 * The canonical matter: one source-neutral record for a Washington family law case.
 * A practice-management system or CRM maps INTO this; forms read FROM it. Forms never
 * see upstream field names, and upstream systems never see form tags.
 *
 * The record speaks in the firm's terms (our client / the other party); Petitioner and
 * Respondent are derived per matter from which side the firm represents.
 */
import { z } from "zod";

export const WA_COUNTIES = [
  "Adams", "Asotin", "Benton", "Chelan", "Clallam", "Clark", "Columbia", "Cowlitz", "Douglas", "Ferry",
  "Franklin", "Garfield", "Grant", "Grays Harbor", "Island", "Jefferson", "King", "Kitsap", "Kittitas",
  "Klickitat", "Lewis", "Lincoln", "Mason", "Okanogan", "Pacific", "Pend Oreille", "Pierce", "San Juan",
  "Skagit", "Skamania", "Snohomish", "Spokane", "Stevens", "Thurston", "Wahkiakum", "Walla Walla",
  "Whatcom", "Whitman", "Yakima",
] as const;

const text = z.string().trim().min(1);                       // whitespace-only counts as missing
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const party = z.object({
  firstName: text,
  middleName: z.string().trim().optional(),
  lastName: text,
  residenceCounty: text,
  residenceState: text,
});

const findings = z.object({
  // RCW 26.09.191(1)/(2): abandonment, child abuse, domestic violence, assault
  abandonmentAbuseOrDomesticViolence: z.boolean(),
  // RCW 26.09.191(3): other problems that may harm the children's best interests
  otherProblems: z.boolean(),
  // RCW 26.09.191 / .192: sex offense or sexual abuse of a child
  sexOffenseOrAbuse: z.boolean(),
});

export const Matter = z
  .object({
    matterId: z.string().regex(/^M-\d{4}-\d{5}$/, "expected M-YYYY-NNNNN"),
    caseType: z.literal("dissolution"),
    county: z.enum(WA_COUNTIES),
    // assigned by the clerk at filing; before filing the line stays blank for the clerk
    caseNumber: z.string().regex(/^\d{2}-3-\d{5}-\d{1,2}$/, "expected a superior court family case number like 26-3-01234-1").optional(),
    representation: z.object({
      firmRepresents: z.enum(["petitioner", "respondent"]),
      attorney: z.object({
        name: text,
        // a string, never a number: "054321" must keep its leading zero
        wsbaNumber: z.string().regex(/^\d{1,6}$/, "WSBA number as a string of digits"),
        firm: text,
        address: z.object({ line1: text, line2: z.string().trim().optional(), city: text, state: z.literal("WA"), zip: z.string().regex(/^\d{5}$/) }),
        email: z.string().email(),
      }),
    }),
    parties: z.object({ client: party, otherParty: party }),
    marriage: z.object({
      date: isoDate,
      city: text,
      state: text,
      household: z.discriminatedUnion("status", [
        z.object({ status: z.literal("same") }),
        z.object({ status: z.literal("separate"), since: isoDate }),
      ]),
    }),
    personalJurisdiction: z.object({
      respondentLivesInWashington: z.boolean(),
      livedInWashingtonWhileMarriedAndPetitionerStillDoes: z.boolean(),
      mayHaveConceivedChildInWashington: z.boolean(),
    }),
    marriageEnded: z.discriminatedUnion("on", [z.object({ on: z.literal("filing") }), z.object({ on: z.literal("date"), date: isoDate })]),
    requests: z.object({
      nameChange: z.boolean(),                 // true: left for the attorney (out of scope)
      feesAndCosts: z.boolean(),
      protectionOrder: z.boolean(),
      restrainingOrder: z.boolean(),
      acceptServiceByEmail: z.boolean(),
    }),
    existingProtectionOrder: z.object({ court: text, caseNumber: text, expires: isoDate }).optional(),
    pregnancy: z.discriminatedUnion("pregnant", [
      z.object({ pregnant: z.literal(false) }),
      z.object({ pregnant: z.literal(true), who: z.enum(["petitioner", "respondent"]) }),
    ]),
    children: z.array(z.object({ name: text, age: z.number().int().min(0).max(17) })).default([]),
    parentingPlan: z
      .object({
        type: z.enum(["proposal", "temporary", "final"]),
        findings,
        supervisedVisitation: z.boolean(),
        // a protection-order proceeding: every attachment stays in the plan, none is removed
        protectionOrderProceeding: z.boolean().default(false),
        parentingTime: z.discriminatedUnion("schedule", [
          z.object({ schedule: z.literal("residential") }),                                     // Attachment R
          z.object({ schedule: z.literal("limited"), childrenLiveWith: z.enum(["petitioner", "respondent"]) }),
        ]),
      })
      .optional(),
  })
  .superRefine((m, ctx) => {
    // Contradictions are refused, never "resolved" by picking a side.
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    if (m.children.length && !m.parentingPlan) add(["parentingPlan"], "required when there are dependent children");
    if (!m.children.length && m.parentingPlan) add(["parentingPlan"], "contradicts: no dependent children listed");
    if (m.marriage.household.status === "separate" && m.marriage.household.since < m.marriage.date) add(["marriage", "household", "since"], "is before the date of marriage");
    if (m.marriageEnded.on === "date" && m.marriageEnded.date < m.marriage.date) add(["marriageEnded", "date"], "is before the date of marriage");
    const pp = m.parentingPlan;
    if (pp) {
      const anyFinding = Object.values(pp.findings).some(Boolean);
      // The form itself: "If no limitations apply in 3.a., 3.b., or 3.c., remove and don't complete Attachments A, B, and C."
      if (pp.supervisedVisitation && !anyFinding) add(["parentingPlan", "supervisedVisitation"], "requires a limitation finding in section 3 (the form removes Attachment C when no limitations apply); confirm with the attorney");
      // "You must include at least one of Attachments R, A, or B."
      if (pp.parentingTime.schedule === "limited" && !anyFinding) add(["parentingPlan", "parentingTime"], "a limited schedule is described in Attachment A or B, which require a limitation finding");
      // A protection-order proceeding with no protection order requested or in place contradicts itself.
      if (pp.protectionOrderProceeding && !m.requests.protectionOrder && !m.existingProtectionOrder) {
        add(["parentingPlan", "protectionOrderProceeding"], "contradicts: no protection order is requested (requests.protectionOrder) or in place (existingProtectionOrder)");
      }
    }
  });

export type Matter = z.infer<typeof Matter>;

export interface MatterIssue {
  path: string;
  problem: "missing" | "invalid";
  message: string;
  allowed?: string[];
}

/** Validate and report EVERY problem at once, split into missing vs invalid. */
export function parseMatter(input: unknown): { ok: true; value: Matter } | { ok: false; issues: MatterIssue[] } {
  const r = Matter.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => {
      const missing = (i.code === "invalid_type" && i.received === "undefined") || (i.code === "too_small" && i.type === "string");
      return {
        path: i.path.join("."),
        problem: missing ? "missing" : "invalid",
        message: missing ? "required" : i.message,
        allowed: i.code === "invalid_enum_value" ? i.options.map(String) : i.code === "invalid_literal" ? [String(i.expected)] : undefined,
      };
    }),
  };
}
