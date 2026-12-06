/**
 * What the engine does NOT do, stated where callers can read it (GET /v1/limitations).
 * State these in any review or demo. Keep them true: remove a line only when the code removes the limitation.
 */
export const LIMITATIONS: { area: string; limitation: string }[] = [
  { area: "review", limitation: "No attorney has reviewed any output. Every generated form needs attorney review before filing. Not legal advice." },
  { area: "review", limitation: "Form-set rules (which forms a matter needs) encode practitioner guidance on the process, without attorney sign-off." },
  { area: "data", limitation: "Synthetic matters only (fixtures/matters). No client data is used by the engine, its fixtures or its tests." },
  { area: "forms", limitation: "Three forms: FL Divorce 200, FL Divorce 201, FL All Family 140. FL All Family 130 (Child Support Order) and 131 (Financial Declaration) are not wired: they need the official .docx files and a decision on the child support calculation engine." },
  { area: "forms", limitation: "Caption and key sections only. ATTORNEY fields (for example everything inside the Parenting Plan attachments) are left blank by design." },
  { area: "forms", limitation: "No calculations. Child support figures must come from an external calculator." },
  { area: "forms", limitation: "The court's filing address on the Summons is a GAP: it needs a maintained table of county clerk addresses." },
  { area: "legal", limitation: "Supervised visitation without an RCW 26.09.191 limitation finding is refused (MATTER_INVALID). Whether it is ever appropriate is an open legal question; the rule changes only on a legal review's answer." },
  { area: "integration", limitation: "Not connected to Salesforce. The field map (GET /v1/mapping) describes a sample org and must be adapted to a real one; the reader is not built." },
  { area: "integration", limitation: "Output is .docx only. No PDF conversion, Adobe Sign or NetDocuments integration." },
  { area: "currency", limitation: "Form currency is checked against a saved snapshot of the courts index, not the live index." },
  { area: "classification", limitation: "PDF classification reads bytes without a PDF parser; it answers 'cannot tell' when compressed object streams could hide form fields." },
  { area: "validation", limitation: "Structural fidelity compares counts and page setup, not wording or fonts. The three-inch top rule rests on the official header being unchanged, not on a measurement." },
  { area: "security", limitation: "Authentication is an optional shared API key (x-api-key)." },
];
