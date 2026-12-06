/** FL Divorce 201 · Petition for Divorce (Dissolution) · Mandatory Form (01/2023) */
import { attorneyLine, courtDate, fullName, hasPersonalJurisdiction, petitioner, respondent } from "../domain/derivations.js";
import { childrenSlots, tick, type FormDef } from "./types.js";

export const petition: FormDef = {
  plan: {
    formId: "fl_divorce_201",
    formNumber: "FL Divorce 201",
    title: "Petition for Divorce (Dissolution)",
    revision: "2023-01",
    source: "forms/source/FL Divorce 201 Petition 2023.01.docx",
    steps: [
      // caption
      { kind: "blank", cls: "DATA", source: "county", anchor: { text: "Superior Court of Washington, County of" }, tag: "county" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "Petitioner (person who started this case):" }, tag: "petitioner_name" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "And Respondent (other spouse):" }, tag: "respondent_name" },
      { kind: "blank", cls: "DATA", source: "caseNumber (blank until the clerk assigns one)", anchor: { text: "No.", nextText: "Petition for Divorce (Dissolution)" }, tag: "case_number" },
      // 1. parties
      { kind: "blank", cls: "DERIVED", source: "petitioner.residenceCounty", anchor: { startsWith: "Petitioner lives in (county):" }, index: 0, tag: "pet_county" },
      { kind: "blank", cls: "DERIVED", source: "petitioner.residenceState", anchor: { startsWith: "Petitioner lives in (county):" }, index: 1, tag: "pet_state" },
      { kind: "blank", cls: "DERIVED", source: "respondent.residenceCounty", anchor: { startsWith: "Respondent lives in (county):" }, index: 0, tag: "resp_county" },
      { kind: "blank", cls: "DERIVED", source: "respondent.residenceState", anchor: { startsWith: "Respondent lives in (county):" }, index: 1, tag: "resp_state" },
      // 2. marriage
      { kind: "blank", cls: "DATA", source: "marriage.date", anchor: { startsWith: "We were married on (date):" }, index: 0, tag: "marriage_date" },
      { kind: "blank", cls: "DATA", source: "marriage.city, marriage.state", anchor: { startsWith: "We were married on (date):" }, index: 1, tag: "marriage_place" },
      { kind: "checkbox", cls: "DATA", source: "marriage.household", anchor: { text: "[ ]\tWe currently live in the same household." }, label: "We currently live in the same household.", tag: "chk_same_household" },
      { kind: "checkbox", cls: "DATA", source: "marriage.household", anchor: { startsWith: "[ ]\tWe began living in separate households on" }, label: "We began living in separate households", tag: "chk_separate_households" },
      { kind: "blank", cls: "DATA", source: "marriage.household.since", anchor: { startsWith: "[ ]\tWe began living in separate households on" }, tag: "separation_date" },
      // 3. personal jurisdiction over the respondent
      { kind: "checkbox", cls: "DERIVED", source: "personalJurisdiction (any reason applies)", anchor: { startsWith: "[ ]\tThe court has personal jurisdiction over the Respondent" }, label: "The court has personal jurisdiction", tag: "chk_pj_has" },
      { kind: "checkbox", cls: "DATA", source: "personalJurisdiction.respondentLivesInWashington", anchor: { text: "[ ]\tThe Respondent lives in Washington state." }, label: "The Respondent lives in Washington state.", tag: "chk_pj_lives" },
      { kind: "checkbox", cls: "DATA", source: "personalJurisdiction.livedInWashingtonWhileMarriedAndPetitionerStillDoes", anchor: { startsWith: "[ ]\tThe Petitioner and the Respondent lived in Washington state while they were married" }, label: "The Petitioner and the Respondent lived in Washington", tag: "chk_pj_lived" },
      { kind: "checkbox", cls: "DATA", source: "personalJurisdiction.mayHaveConceivedChildInWashington", anchor: { startsWith: "[ ]\tThe Petitioner and the Respondent may have conceived a child" }, label: "The Petitioner and the Respondent may have conceived", tag: "chk_pj_conceived" },
      { kind: "checkbox", cls: "DERIVED", source: "personalJurisdiction (no reason applies)", anchor: { startsWith: "[ ]\tThe court does not have personal jurisdiction over the Respondent." }, label: "The court does not have personal jurisdiction", tag: "chk_pj_none" },
      // 4. when the marital community ended
      { kind: "checkbox", cls: "DATA", source: "marriageEnded", anchor: { text: "[ ]\tthe date this Petition is filed." }, label: "the date this Petition is filed.", tag: "chk_ended_on_filing" },
      { kind: "checkbox", cls: "DATA", source: "marriageEnded", anchor: { startsWith: "[ ]\t(date):\t, which is when" }, label: "(date):", tag: "chk_ended_on_date" },
      { kind: "blank", cls: "DATA", source: "marriageEnded.date", anchor: { startsWith: "[ ]\t(date):\t, which is when" }, tag: "ended_date" },
      // 5. name change
      { kind: "checkbox", cls: "DATA", source: "requests.nameChange", anchor: { text: "[ ]\tNo request.", prevText: "5.\tName Change" }, label: "No request.", tag: "chk_no_name_change" },
      // 11. fees
      { kind: "checkbox", cls: "DATA", source: "requests.feesAndCosts", anchor: { text: "[ ]\tNo request.", prevText: "11.\tFees and Costs" }, label: "No request.", tag: "chk_no_fees" },
      { kind: "checkbox", cls: "DATA", source: "requests.feesAndCosts", anchor: { startsWith: "[ ]\tOrder my spouse to pay my lawyer’s fees" }, label: "Order my spouse to pay", tag: "chk_fees" },
      // 12. protection order
      { kind: "checkbox", cls: "DATA", source: "requests.protectionOrder", anchor: { text: "[ ]\tNo. I do not want a Protection Order." }, label: "No.", tag: "chk_po_no" },
      { kind: "checkbox", cls: "DATA", source: "requests.protectionOrder", anchor: { startsWith: "[ ]\tYes. (You must file a Petition for Protection Order" }, label: "Yes.", tag: "chk_po_yes" },
      { kind: "checkbox", cls: "DATA", source: "existingProtectionOrder", anchor: { startsWith: "[ ]\tThere already is a Protection Order" }, label: "There already is a Protection Order", tag: "chk_po_existing" },
      { kind: "blank", cls: "DATA", source: "existingProtectionOrder.court", anchor: { text: "Court that issued the order:" }, tag: "po_court" },
      { kind: "blank", cls: "DATA", source: "existingProtectionOrder.caseNumber", anchor: { text: "Case number:", prevText: "Court that issued the order:" }, tag: "po_case_number" },
      { kind: "blank", cls: "DATA", source: "existingProtectionOrder.expires", anchor: { text: "Expiration date:" }, tag: "po_expires" },
      // 13. restraining order (which restraints to ask for is the attorney's call)
      { kind: "checkbox", cls: "DATA", source: "requests.restrainingOrder", anchor: { text: "[ ]\tNo (Skip to 14.)" }, label: "No (Skip to 14.)", tag: "chk_ro_no" },
      { kind: "checkbox", cls: "DATA", source: "requests.restrainingOrder", anchor: { startsWith: "[ ]\tYes (Check the type of orders you want)" }, label: "Yes", tag: "chk_ro_yes" },
      // 14. pregnancy
      { kind: "checkbox", cls: "DATA", source: "pregnancy", anchor: { text: "[ ] Yes [ ] No", prevText: "14.\tIs one of the spouses pregnant?" }, label: "Yes", tag: "chk_pregnant_yes" },
      { kind: "checkbox", cls: "DATA", source: "pregnancy", anchor: { text: "[ ] Yes [ ] No", prevText: "14.\tIs one of the spouses pregnant?" }, label: "No", tag: "chk_pregnant_no" },
      { kind: "checkbox", cls: "DATA", source: "pregnancy.who", anchor: { startsWith: "If Yes, who is pregnant?" }, label: "Petitioner", tag: "chk_pregnant_pet" },
      { kind: "checkbox", cls: "DATA", source: "pregnancy.who", anchor: { startsWith: "If Yes, who is pregnant?" }, label: "Respondent", tag: "chk_pregnant_resp" },
      // 15. children
      { kind: "checkbox", cls: "DERIVED", source: "children (none)", anchor: { startsWith: "[ ]\tMy spouse and I have no children together who are still dependent. (Skip to 16.)" }, label: "My spouse and I have no children", tag: "chk_no_children" },
      { kind: "checkbox", cls: "DERIVED", source: "children (some)", anchor: { startsWith: "[ ]\tMy spouse and I have the following children together" }, label: "My spouse and I have the following children", tag: "chk_children" },
      { kind: "numberedSlots", cls: "DATA", source: "children[].name, children[].age", header: ["Child’s name", "Age"], prefix: "child" },
      // 16.–18. consequences of having no children
      { kind: "checkbox", cls: "DERIVED", source: "children (none)", anchor: { startsWith: "[ ]\tDoes not apply. My spouse and I have no children together" }, label: "Does not apply.", tag: "chk_uccjea_na" },
      { kind: "checkbox", cls: "DERIVED", source: "children (none)", anchor: { startsWith: "[ ]\tMy spouse and I have no children together who are under 18" }, label: "My spouse and I have no children", tag: "chk_pp_none" },
      { kind: "checkbox", cls: "DERIVED", source: "children (some): a parenting plan is requested", anchor: { startsWith: "[ ]\tI ask the court to order a Parenting Plan" }, label: "I ask the court to order a Parenting Plan", tag: "chk_pp_request" },
      { kind: "checkbox", cls: "DERIVED", source: "form set: the proposed Parenting Plan is generated with this Petition", anchor: { text: "[ ]\tat the same time as this Petition." }, label: "at the same time as this Petition.", tag: "chk_pp_same_time" },
      { kind: "checkbox", cls: "DERIVED", source: "children (none)", anchor: { text: "[ ]\tMy spouse and I have no children together who are still dependent." }, label: "My spouse and I have no children", tag: "chk_cs_none" },
      // signatures: print names only; signing and dating are for people
      { kind: "blank", cls: "DERIVED", source: "petitioner name", anchor: { text: "", nextText: "Petitioner signs here\tPrint name" }, index: 1, tag: "pet_print_name" },
      { kind: "blank", cls: "DATA", source: "representation.attorney (name, WSBA No.)", anchor: { text: "", nextText: "Petitioner’s lawyer signs here" }, index: 1, tag: "lawyer_print_name" },
    ],
  },
  attachments: [],
  applies: (m) => m.representation.firmRepresents === "petitioner" || "the Petition is filed by the petitioner; this firm represents the respondent",
  include: () => ({}),
  context: (m, cap) => {
    const pet = petitioner(m), resp = respondent(m);
    const separate = m.marriage.household.status === "separate";
    const kids = m.children.length > 0;
    const pj = m.personalJurisdiction;
    const po = m.existingProtectionOrder;
    const preg = m.pregnancy;
    return {
      county: m.county,
      petitioner_name: fullName(pet),
      respondent_name: fullName(resp),
      case_number: m.caseNumber ?? "",
      pet_county: pet.residenceCounty, pet_state: pet.residenceState,
      resp_county: resp.residenceCounty, resp_state: resp.residenceState,
      marriage_date: courtDate(m.marriage.date),
      marriage_place: `${m.marriage.city}, ${m.marriage.state}`,
      chk_same_household: tick(!separate),
      chk_separate_households: tick(separate),
      separation_date: m.marriage.household.status === "separate" ? courtDate(m.marriage.household.since) : "",
      chk_pj_has: tick(hasPersonalJurisdiction(m)),
      chk_pj_lives: tick(pj.respondentLivesInWashington),
      chk_pj_lived: tick(pj.livedInWashingtonWhileMarriedAndPetitionerStillDoes),
      chk_pj_conceived: tick(pj.mayHaveConceivedChildInWashington),
      chk_pj_none: tick(!hasPersonalJurisdiction(m)),
      chk_ended_on_filing: tick(m.marriageEnded.on === "filing"),
      chk_ended_on_date: tick(m.marriageEnded.on === "date"),
      ended_date: m.marriageEnded.on === "date" ? courtDate(m.marriageEnded.date) : "",
      chk_no_name_change: tick(!m.requests.nameChange),
      chk_no_fees: tick(!m.requests.feesAndCosts),
      chk_fees: tick(m.requests.feesAndCosts),
      chk_po_no: tick(!m.requests.protectionOrder),
      chk_po_yes: tick(m.requests.protectionOrder),
      chk_po_existing: tick(Boolean(po)),
      po_court: po?.court ?? "",
      po_case_number: po?.caseNumber ?? "",
      po_expires: po ? courtDate(po.expires) : "",
      chk_ro_no: tick(!m.requests.restrainingOrder),
      chk_ro_yes: tick(m.requests.restrainingOrder),
      chk_pregnant_yes: tick(preg.pregnant),
      chk_pregnant_no: tick(!preg.pregnant),
      chk_pregnant_pet: tick(preg.pregnant && preg.who === "petitioner"),
      chk_pregnant_resp: tick(preg.pregnant && preg.who === "respondent"),
      chk_no_children: tick(!kids),
      chk_children: tick(kids),
      ...childrenSlots(m, cap.child ?? 0),
      chk_uccjea_na: tick(!kids),
      chk_pp_none: tick(!kids),
      chk_pp_request: tick(kids),
      chk_pp_same_time: tick(kids),
      chk_cs_none: tick(!kids),
      pet_print_name: fullName(pet),
      lawyer_print_name: attorneyLine(m),
    };
  },
  manual: [
    { cls: "ATTORNEY", field: "6–10 Written agreements, real and personal property, debts, spousal support", why: "how to divide property and whether to ask for support are legal strategy" },
    { cls: "ATTORNEY", field: "13 Restraining order types", why: "which restraints to request is the attorney's judgment" },
    { cls: "ATTORNEY", field: "15a–c Children's homes and other cases; 16 jurisdiction reasons; 18 child support requests", why: "legal assessment (UCCJEA, support requests)" },
    { cls: "ATTORNEY", field: "Signatures, dates, 'Signed at'", why: "signed by a person" },
    { cls: "GAP", field: "2 Prior domestic partnerships / committed intimate relationship; 19 children from other relationships", why: "not in the matter record yet" },
    { cls: "COURT", field: "Case No. (before filing)", why: "assigned by the clerk" },
  ],
};
