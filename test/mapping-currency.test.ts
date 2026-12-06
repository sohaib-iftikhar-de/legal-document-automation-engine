/**
 * The Salesforce field map carries the October 2026 corrections, and every tag plan's
 * sources resolve to canonical paths the matter schema actually has. The currency check
 * reports a newer court revision and never acts on it.
 */
import { describe, expect, it } from "vitest";
import { Matter } from "../src/domain/matter.js";
import { CATALOG } from "../src/forms/catalog.js";
import { compareCurrency, loadSnapshot, type IndexSnapshot } from "../src/forms/currency.js";
import { SALESFORCE_MAP, SALESFORCE_SUPERSEDED, salesforceSourcesFor } from "../src/mapping/salesforce.js";

/** Every dotted path of the zod matter schema (unwrapping optional / default / effects / unions). */
function schemaPaths(): Set<string> {
  const out = new Set<string>();
  const walk = (t: any, prefix: string) => {
    while (t?._def?.innerType || t?._def?.schema) t = t._def.innerType ?? t._def.schema;
    if (prefix) out.add(prefix);
    const tn = t?._def?.typeName;
    if (tn === "ZodObject") for (const [k, v] of Object.entries(t.shape)) walk(v, prefix ? `${prefix}.${k}` : k);
    else if (tn === "ZodArray") walk(t._def.type, prefix);
    else if (tn === "ZodDiscriminatedUnion" || tn === "ZodUnion") for (const o of t._def.options) walk(o, prefix);
  };
  walk(Matter, "");
  return out;
}

describe("Salesforce field map", () => {
  const byPath = Object.fromEntries(SALESFORCE_MAP.map((e) => [e.path, e]));

  it("every entry names a path the canonical matter really has, once", () => {
    const paths = schemaPaths();
    for (const e of SALESFORCE_MAP) expect(paths.has(e.path), e.path).toBe(true);
    expect(new Set(SALESFORCE_MAP.map((e) => e.path)).size).toBe(SALESFORCE_MAP.length);
  });

  it("bar number comes from the attorney's User record, as text", () => {
    expect(byPath["representation.attorney.wsbaNumber"]).toMatchObject({
      status: "measured", salesforce: { object: "Matters__c", field: "Primary_Attorney__r.Bar_Number__c" },
    });
    expect(byPath["representation.attorney.wsbaNumber"].salesforce!.type).toMatch(/^Text/);
  });

  it("county comes from County__c, not Venue_CO__c", () => {
    expect(byPath.county.salesforce).toMatchObject({ field: "County__c" });
    expect(JSON.stringify(SALESFORCE_MAP.filter((e) => e.salesforce))).not.toMatch(/Venue_CO__c"/);
  });

  it("the dead and misleading fields are recorded as superseded", () => {
    expect(SALESFORCE_SUPERSEDED.map((s) => s.field)).toEqual(
      expect.arrayContaining(["Matters__c.Bar_Number__c", "Matters__c.Venue_CO__c", "Matters__c.State__c", "Expenses__c"]),
    );
    // nothing current maps onto a superseded field
    const current = SALESFORCE_MAP.flatMap((e) => (e.salesforce ? [`${e.salesforce.object}.${e.salesforce.field}`] : []));
    for (const s of SALESFORCE_SUPERSEDED) expect(current).not.toContain(s.field);
  });

  it("legal judgment is never mapped from intake data", () => {
    for (const p of ["parentingPlan.findings", "parentingPlan.type", "parentingPlan.parentingTime", "parentingPlan.supervisedVisitation"]) {
      expect(byPath[p].status, p).toBe("attorney-input");
      expect(byPath[p].salesforce, p).toBeUndefined();
    }
  });

  it("every DATA field on every form has a map entry behind it", () => {
    const unmapped = Object.values(CATALOG).flatMap((def) =>
      def.plan.steps.filter((s) => s.cls === "DATA" && salesforceSourcesFor(s.source).length === 0).map((s) => `${def.plan.formId}: ${s.source}`));
    expect(unmapped).toEqual([]);
  });

  it("petitioner/respondent in a plan source resolve to both parties", () => {
    expect(salesforceSourcesFor("petitioner.residenceCounty").map((e) => e.path)).toEqual(
      expect.arrayContaining(["parties.client", "parties.client.residenceCounty", "parties.otherParty", "parties.otherParty.residenceCounty"]),
    );
  });
});

describe("form currency", () => {
  const snap = (forms: Record<string, string>): IndexSnapshot => ({ live: false, capturedAt: "2026-10-26", basis: "test", index: "x", forms });
  const held = [{ formId: "fl_all_family_140", formNumber: "FL All Family 140", revision: "2025-07" as string | null }];

  it("the saved snapshot agrees with every plan in the catalog", () => {
    const s = loadSnapshot();
    expect(s.live).toBe(false);
    for (const def of Object.values(CATALOG)) expect(s.forms[def.plan.formNumber], def.plan.formNumber).toBe(def.plan.revision);
  });

  it("current, behind, ahead, not approved, not in the index", () => {
    expect(compareCurrency(held, snap({ "FL All Family 140": "2025-07" })).forms[0].status).toBe("current");
    const behind = compareCurrency(held, snap({ "FL All Family 140": "2027-01" }));
    expect(behind.current).toBe(false);
    expect(behind.forms[0]).toMatchObject({ status: "behind", indexRevision: "2027-01", heldRevision: "2025-07" });
    expect(behind.forms[0].action).toMatch(/review and approve/);
    expect(compareCurrency(held, snap({ "FL All Family 140": "2024-01" })).forms[0].status).toBe("ahead-of-snapshot");
    expect(compareCurrency([{ ...held[0], revision: null }], snap({ "FL All Family 140": "2025-07" })).forms[0].status).toBe("not-approved");
    expect(compareCurrency(held, snap({})).forms[0].status).toBe("not-in-index");
  });
});
