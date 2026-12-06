/** FL Divorce 200 · Summons: Notice about a Marriage or Domestic Partnership · Mandatory Form (09/2026) */
import { attorneyAddress, attorneyLine, fullName, petitioner, respondent } from "../domain/derivations.js";
import { tick, type FormDef } from "./types.js";

export const summons: FormDef = {
  plan: {
    formId: "fl_divorce_200",
    formNumber: "FL Divorce 200",
    title: "Summons: Notice about a Marriage or Domestic Partnership",
    revision: "2026-09",
    source: "forms/source/FL Divorce 200 Summons 2026.09.docx",
    steps: [
      { kind: "blank", cls: "DATA", source: "county", anchor: { text: "Superior Court of Washington, County of", nextText: "In re the marriage" }, tag: "county" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "Petitioner (person who started this case):" }, tag: "petitioner_name" },
      { kind: "blank", cls: "DERIVED", source: "parties + representation.firmRepresents", anchor: { text: "", prevText: "And Respondent (other spouse / partner):" }, tag: "respondent_name" },
      { kind: "blank", cls: "DATA", source: "caseNumber (blank until the clerk assigns one)", anchor: { text: "Case No." }, tag: "case_number" },
      { kind: "checkbox", cls: "DERIVED", source: "caseType = dissolution of a marriage", anchor: { startsWith: "[ ] To end your marriage." }, label: "To end your marriage.", tag: "chk_end_marriage" },
      { kind: "checkbox", cls: "DERIVED", source: "representation (lawyer accepts service)", anchor: { startsWith: "[ ] Petitioner\t[ ] Petitioner’s Lawyer" }, label: "Petitioner’s Lawyer (name):", tag: "chk_service_lawyer" },
      { kind: "append", cls: "DATA", source: "representation.attorney", anchor: { startsWith: "[ ] Petitioner\t[ ] Petitioner’s Lawyer" }, tag: "service_lawyer_name" },
      { kind: "emptyPara", cls: "DATA", source: "representation.attorney.address", anchor: { startsWith: "Petitioner's Address for Service:" }, tag: "service_address" },
      { kind: "checkbox", cls: "DATA", source: "requests.acceptServiceByEmail", anchor: { startsWith: "[ ]\tEmail (optional)" }, label: "Email (optional)", tag: "chk_email_service" },
      { kind: "blank", cls: "DATA", source: "representation.attorney.email (only if email service accepted)", anchor: { startsWith: "[ ]\tEmail (optional)" }, tag: "service_email" },
      { kind: "underscore", cls: "DATA", source: "county", anchor: { startsWith: "Superior Court of Washington, County of ____" }, tag: "court_county" },
      { kind: "blank", cls: "DATA", source: "representation.attorney (print name and WSBA No.)", anchor: { text: "", nextText: "Print name of Petitioner or lawyer and WSBA No." }, tag: "signer_print_name" },
    ],
  },
  attachments: [],
  applies: (m) => m.representation.firmRepresents === "petitioner" || "the Summons is served by the petitioner; this firm represents the respondent",
  include: () => ({}),
  context: (m) => ({
    county: m.county,
    petitioner_name: fullName(petitioner(m)),
    respondent_name: fullName(respondent(m)),
    case_number: m.caseNumber ?? "",
    chk_end_marriage: tick(true),
    chk_service_lawyer: tick(true),
    service_lawyer_name: m.representation.attorney.name,
    service_address: attorneyAddress(m),
    chk_email_service: tick(m.requests.acceptServiceByEmail),
    service_email: m.requests.acceptServiceByEmail ? m.representation.attorney.email : "",
    court_county: m.county,
    signer_print_name: attorneyLine(m),
  }),
  manual: [
    { cls: "GAP", field: "Court's Address for filing", why: "needs a maintained reference table of county clerk addresses" },
    { cls: "ATTORNEY", field: "Signature of Petitioner or lawyer, Date", why: "signed by a person" },
    { cls: "COURT", field: "Case No. (before filing)", why: "assigned by the clerk; left blank when the matter has none" },
  ],
};
