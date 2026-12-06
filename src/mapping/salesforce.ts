/**
 * Salesforce -> canonical matter field map.
 *
 * Salesforce is the client/matter system of record and the first consumer of this service.
 * The canonical matter (src/domain/matter.ts) is the integration seam: Salesforce maps INTO
 * it, forms read FROM it, and every Washington rule stays out of Salesforce.
 *
 * The API names, counts and fill rates describe a sample legal-matter org (synthetic data):
 * schema, types and aggregate counts only. Fill rates are across its 647 Washington matters.
 * Adapt the API names to your own org, and measure fill rates there before trusting a field.
 *
 * Status of each entry, strongest first:
 *   measured        the API name is known and its fill rate on WA matters was measured
 *   exists          the field is confirmed in the schema; how often it is used was not measured
 *   unconfirmed     a field is known by label or object, but the API name or meaning is not settled
 *   gap             plainly data, but no Salesforce field has been found for it
 *   attorney-input  legal judgment: entered by the attorney, never read from intake data
 *
 * The Salesforce reader that applies this map is not built yet; callers supply the matter.
 */

export type MappingStatus = "measured" | "exists" | "unconfirmed" | "gap" | "attorney-input";

export interface MappingEntry {
  path: string;                                  // canonical matter path
  status: MappingStatus;
  salesforce?: { object: string; field: string; type?: string };
  label?: string;                                // the field as named in the fill-rate pass, when the API name is not recorded
  fillRateWA?: string;                           // across the sample org's 647 Washington matters
  note: string;
  owner?: string;                                // the role that can settle an open entry
}

export const SALESFORCE_SCOPE = {
  environment: "sample legal-matter org (synthetic data); schema, API names, types and aggregate counts",
  measured: "across 13,259 matters",
  washingtonMatters: {
    filter: "Matters__c.Office__r.State__c = 'WASHINGTON'",
    count: 647,
    note: "Matter-level state is not reliable: Matters__c.State__c = 'Washington' returns 1 matter",
  },
};

export const SALESFORCE_MAP: MappingEntry[] = [
  { path: "matterId", status: "unconfirmed", salesforce: { object: "Matters__c", field: "(record)" },
    note: "the matter record is the root; which field carries the firm's matter number is org-specific", owner: "CRM administrator" },
  { path: "caseType", status: "measured", salesforce: { object: "Matters__c", field: "Case_Type__c", type: "Picklist" }, fillRateWA: "100%",
    note: "a flat 28-value multi-state list. Form selection is a composite of case type + state + flags. values borrowed from another state's terminology need review", owner: "Legal operations" },
  { path: "county", status: "measured", salesforce: { object: "Matters__c", field: "County__c" }, fillRateWA: "85%",
    note: "the Washington county source. Not Venue_CO__c (6% on WA matters; a venue field built for Colorado courts), which stays useful for court address data where present" },
  { path: "caseNumber", status: "unconfirmed", label: "Case Number", fillRateWA: "79%",
    note: "measured by label; API name org-specific. Blank before filing, which the forms allow", owner: "CRM administrator" },
  { path: "representation.firmRepresents", status: "unconfirmed",
    note: "two party vocabularies exist (Client/OP and Petitioner/Respondent); resolved per matter into this one value", owner: "Salesforce developer" },
  { path: "representation.attorney.name", status: "measured", salesforce: { object: "Matters__c", field: "Primary_Attorney__r.Name", type: "Lookup(User)" }, fillRateWA: "100%",
    note: "Primary Attorney is set on every WA matter" },
  { path: "representation.attorney.wsbaNumber", status: "measured", salesforce: { object: "Matters__c", field: "Primary_Attorney__r.Bar_Number__c", type: "Text(20), unique" }, fillRateWA: "647 of 647",
    note: "on the attorney's User record. Text, so a leading zero (WSBA #054321) survives. Matters__c.Bar_Number__c is dead (see superseded)" },
  { path: "representation.attorney.email", status: "unconfirmed", salesforce: { object: "Matters__c", field: "Primary_Attorney__r.Email", type: "Email (standard User field)" },
    note: "standard User field; use not measured" },
  { path: "representation.attorney.firm", status: "unconfirmed", note: "firm name: constant or office-specific; not recorded" },
  { path: "representation.attorney.address", status: "unconfirmed", salesforce: { object: "Matters__c", field: "Office__r" },
    note: "the office the matter belongs to; which office fields hold the service address is org-specific", owner: "CRM administrator" },
  { path: "parties.client", status: "unconfirmed", salesforce: { object: "Account", field: "(Person Account)" }, label: "Petitioner / Respondent", fillRateWA: "72% / 71%",
    note: "parties are Person Accounts (32 record types). Names are split into firstName / middleName / lastName here", owner: "Salesforce developer" },
  { path: "parties.otherParty", status: "unconfirmed", salesforce: { object: "Account", field: "(Person Account)" }, label: "Petitioner / Respondent", fillRateWA: "72% / 71%",
    note: "as parties.client" },
  { path: "parties.client.residenceCounty", status: "gap",
    note: "Street_Address, City and Zip_Code are not on Matters__c. Locate them on Account or confirm as a gap", owner: "CRM administrator" },
  { path: "parties.otherParty.residenceCounty", status: "gap", note: "as parties.client.residenceCounty", owner: "CRM administrator" },
  { path: "marriage.date", status: "unconfirmed", label: "Date of Marriage", fillRateWA: "38% (~55% on divorce matters)",
    note: "required by the Petition; matters without it are refused (MATTER_INCOMPLETE) rather than filled blank. Low fill rates point to an intake gap", owner: "Legal operations" },
  { path: "marriage.household.since", status: "unconfirmed", label: "Date of Separation", fillRateWA: "30%", note: "only needed when the spouses live apart" },
  { path: "marriage.city", status: "gap", note: "place of marriage not identified" },
  { path: "marriage.state", status: "gap", note: "place of marriage not identified" },
  { path: "personalJurisdiction", status: "unconfirmed", label: "Jurisdiction", fillRateWA: "73%",
    note: "a field labelled Jurisdiction was measured; whether it holds the Petition's personal-jurisdiction reasons is not established" },
  { path: "marriageEnded", status: "gap", note: "no field identified" },
  { path: "requests.nameChange", status: "exists", salesforce: { object: "Matters__c", field: "Name_Change__c", type: "Checkbox" }, note: "a required boolean; use not measured" },
  { path: "requests.feesAndCosts", status: "attorney-input", note: "a request the attorney decides to make" },
  { path: "requests.protectionOrder", status: "attorney-input", note: "a request the attorney decides to make" },
  { path: "requests.restrainingOrder", status: "attorney-input", note: "a request the attorney decides to make" },
  { path: "requests.acceptServiceByEmail", status: "gap", note: "firm practice; no field identified" },
  { path: "existingProtectionOrder", status: "gap", note: "issuing court, case number and expiry of an existing order: no field identified" },
  { path: "pregnancy", status: "gap", note: "no field identified" },
  { path: "children", status: "unconfirmed", salesforce: { object: "Children__c", field: "(child records)" },
    note: "68 fields on the child object. Where children's names and dates of birth live is open; Child_Age is not on Matters__c", owner: "CRM administrator" },
  { path: "parentingPlan.type", status: "attorney-input", note: "proposal, temporary or final: the attorney's choice" },
  { path: "parentingPlan.findings", status: "attorney-input", note: "RCW 26.09.191 / .192 findings. Never inferred from intake data" },
  { path: "parentingPlan.supervisedVisitation", status: "attorney-input", note: "the attorney's request or the court's order" },
  { path: "parentingPlan.parentingTime", status: "attorney-input", note: "the schedule is negotiated or ordered" },
  { path: "parentingPlan.protectionOrderProceeding", status: "unconfirmed", salesforce: { object: "Matters__c", field: "Case_Type__c" },
    note: "21 WA matters have case type Protection Order. How that case type maps onto this flag for a parenting plan is not confirmed", owner: "Family law practice lead" },
];

/** Fields a mapping once used, or might be tempted to use, and why not. */
export const SALESFORCE_SUPERSEDED = [
  { field: "Matters__c.Bar_Number__c", type: "Number(18,0)", finding: "populated on 0 of 13,259 matters, and a Number would drop the leading zero", use: "Matters__c.Primary_Attorney__r.Bar_Number__c" },
  { field: "Matters__c.Venue_CO__c", finding: "6% on WA matters. It is a Colorado venue field: present in the schema, rarely filled for Washington", use: "Matters__c.County__c (85%)" },
  { field: "Matters__c.State__c", finding: "'Washington' returns 1 matter", use: "Matters__c.Office__r.State__c = 'WASHINGTON' (647)" },
  { field: "Expenses__c", finding: "1 record, no relationship to Matters__c: dead", use: "excluded" },
];

/** Names a mapping referred to that do not exist on Matters__c. Each must be located on Account or a child object, or confirmed as a gap. */
export const NOT_ON_MATTERS = [
  "Children", "Street_Address", "City", "Zip_Code", "Debt", "Housing", "Credit_Card", "Marital_or_Separate", "Child_Age", "Court_Branch_Name",
];

/** Intake certification gates: a readiness signal before generation (not yet enforced). */
export const READINESS_GATES = ["Matters__c.Vitals_Certified__c", "Matters__c.Children_Certified__c"];

/** Translations made in the mapping layer instead of migrating Salesforce picklists. */
export const TRANSLATIONS = [
  { field: "property classification", salesforce: "Marital / Separate / Mixed (Colorado terms)", washington: "Community / Separate",
    note: "a cosmetic difference: translate here, never migrate picklists. Not used by the forms covered today (property is an ATTORNEY section)" },
  { field: "party vocabulary", salesforce: "Client / OP and Petitioner / Respondent", washington: "Petitioner / Respondent", note: "resolved per matter from representation.firmRepresents" },
];

const pathsIn = (source: string) =>
  [...source.matchAll(/[A-Za-z][A-Za-z0-9]*(?:(?:\[\])?\.[A-Za-z][A-Za-z0-9]*)*/g)]
    .map((m) => m[0].replace(/\[\]/g, ""))
    // forms speak of the petitioner / respondent; the record holds client / otherParty
    .flatMap((p) => (/^(petitioner|respondent)\./.test(p) ? [p.replace(/^\w+/, "parties.client"), p.replace(/^\w+/, "parties.otherParty")] : [p]));

/** The map entries behind a tag plan step's `source` text, e.g. "children[].name, children[].age". */
export function salesforceSourcesFor(source: string): MappingEntry[] {
  const want = pathsIn(source);
  return SALESFORCE_MAP.filter((e) => want.some((p) => p === e.path || p.startsWith(`${e.path}.`) || e.path.startsWith(`${p}.`)));
}
