/**
 * Form currency: are the revisions we hold still the ones the court publishes?
 *
 * Once the firm holds its own templates, keeping them current is the firm's job (a vendor
 * used to do it). A newer revision is only ever REPORTED here. It is built, reviewed and
 * approved by a person (build:forms, then POST /v1/forms/:id/versions/:revision/approve),
 * never published automatically.
 *
 * Today the comparison runs against a saved snapshot of the courts index
 * (forms/courts-index.snapshot.json), not the live index.
 */
import { readFileSync } from "node:fs";

export interface IndexSnapshot {
  live: boolean;
  capturedAt: string;
  basis: string;
  index: string;
  forms: Record<string, string>;      // form number -> "YYYY-MM"
}

export type CurrencyStatus = "current" | "behind" | "ahead-of-snapshot" | "not-approved" | "not-in-index";

export interface CurrencyRow {
  formId: string;
  formNumber: string;
  heldRevision: string | null;        // latest APPROVED revision
  indexRevision: string | null;
  status: CurrencyStatus;
  action?: string;
}

export const SNAPSHOT_PATH = "forms/courts-index.snapshot.json";

export const loadSnapshot = (path = SNAPSHOT_PATH): IndexSnapshot => JSON.parse(readFileSync(path, "utf8"));

export function compareCurrency(held: { formId: string; formNumber: string; revision: string | null }[], snapshot: IndexSnapshot) {
  const rows: CurrencyRow[] = held.map((h) => {
    const indexRevision = snapshot.forms[h.formNumber] ?? null;
    const base = { formId: h.formId, formNumber: h.formNumber, heldRevision: h.revision, indexRevision };
    if (!indexRevision) return { ...base, status: "not-in-index", action: "the snapshot does not list this form; check the courts index by hand" };
    if (!h.revision) return { ...base, status: "not-approved", action: "no approved revision is held" };
    // "YYYY-MM" compares correctly as text
    if (h.revision === indexRevision) return { ...base, status: "current" };
    if (h.revision < indexRevision) return { ...base, status: "behind", action: `the court publishes ${indexRevision}: add the new form, build it, review and approve it` };
    return { ...base, status: "ahead-of-snapshot", action: "the snapshot is older than the form held; refresh the snapshot" };
  });
  return {
    snapshot: { live: snapshot.live, capturedAt: snapshot.capturedAt, basis: snapshot.basis, index: snapshot.index },
    current: rows.every((r) => r.status === "current"),
    forms: rows,
  };
}
