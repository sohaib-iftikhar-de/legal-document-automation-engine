import { parentingPlan } from "./fl-all-family-140-parenting-plan.js";
import { summons } from "./fl-divorce-200-summons.js";
import { petition } from "./fl-divorce-201-petition.js";
import type { FormDef } from "./types.js";

export const CATALOG: Record<string, FormDef> = Object.fromEntries(
  [summons, petition, parentingPlan].map((f) => [f.plan.formId, f]),
);

export const getForm = (id: string): FormDef | undefined => CATALOG[id];
