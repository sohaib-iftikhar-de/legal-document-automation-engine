/**
 * A tag plan says WHERE each value goes in an official court form, and how sure we are
 * that we are in the right place. Every step is anchored by the text a person sees,
 * and the anchor must match exactly one paragraph of the pristine form.
 */

/** How a paragraph is identified. All text is compared after whitespace normalisation (tabs kept). */
export interface Anchor {
  text?: string;        // whole paragraph text, exactly
  startsWith?: string;  // paragraph text starts with this
  prevText?: string;    // nearest non-empty paragraph above starts with this
  nextText?: string;    // nearest non-empty paragraph below starts with this
}

/**
 * Field classification (applies to every blank and box on a form):
 *   DATA     straight from the matter record (a name, a date, a county)
 *   DERIVED  computed by rules from the matter (e.g. which limitation box, which attachment)
 *   ATTORNEY needs legal judgment: never automated, left blank for a person
 *   COURT    filled by the judge or clerk: never automated
 *   GAP      plainly data, but the matter record doesn't carry it yet
 * Only DATA and DERIVED are ever tagged.
 */
export type FieldClass = "DATA" | "DERIVED";

interface Base {
  cls: FieldClass;
  source: string;       // which matter fields / rule feed this, for the field contract
}

export type Step = Base & (
  | { kind: "blank"; anchor: Anchor; index?: number; tag: string }        // underlined tab fill-in line
  | { kind: "checkbox"; anchor: Anchor; label: string; tag: string }      // "[  ] label" -> "[X] label"
  | { kind: "underscore"; anchor: Anchor; index?: number; tag: string }   // "_______" run
  | { kind: "append"; anchor: Anchor; tag: string }                       // value after a label
  | { kind: "emptyPara"; anchor: Anchor; tag: string }                    // the empty line directly under the anchored label
  | { kind: "numberedSlots"; header: string[]; prefix: string }          // bounded table with "1." … "n." name cells + age cells
);

export interface Plan {
  formId: string;
  formNumber: string;   // e.g. "FL Divorce 201"
  title: string;
  revision: string;     // "YYYY-MM": must match "(MM/YYYY)" printed in the form's own footers
  source: string;       // file under forms/source, exactly as published by the court
  steps: Step[];
}
