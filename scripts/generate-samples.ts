/**
 * Fill every form each fixture matter needs, without a database, and write the results to
 * samples/ with their receipts. Useful for reviewing output in Word before approving a form.
 *
 *   npm run generate
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tag } from "../src/build/tagger.js";
import { formSet } from "../src/domain/derivations.js";
import { CATALOG } from "../src/forms/catalog.js";
import { checkMatter, generate, Refusal } from "../src/runtime/generate.js";

const OUT = "samples";
mkdirSync(OUT, { recursive: true });
const forms = Object.fromEntries(Object.values(CATALOG).map((f) => {
  const source = readFileSync(f.plan.source);
  return [f.plan.formId, { source, ...tag(source, f.plan) }];
}));

let failed = false;
for (const file of readdirSync("fixtures/matters").filter((f) => f.endsWith(".json")).sort()) {
  const name = file.replace(/\.json$/, "");
  const m = checkMatter(JSON.parse(readFileSync(`fixtures/matters/${file}`, "utf8")));
  for (const { formId } of formSet(m)) {
    try {
      const { document, receipt } = generate(CATALOG[formId], m, forms[formId]);
      writeFileSync(`${OUT}/${name}.${formId}.docx`, document);
      writeFileSync(`${OUT}/${name}.${formId}.receipt.json`, JSON.stringify(receipt, null, 2));
      console.log(`${name.padEnd(42)} ${CATALOG[formId].plan.formNumber.padEnd(18)} ` +
        `attachments kept ${(receipt.attachmentsKept.join(",") || "-").padEnd(8)} ${receipt.validation.map((v) => `${v.layer}:${v.ok ? "pass" : "FAIL"}`).join(" ")}`);
    } catch (e) {
      failed = true;
      console.error(`${name} ${formId} REFUSED ${e instanceof Refusal ? `${e.code} ${e.message}` : (e as Error).message}`);
    }
  }
}
process.exit(failed ? 1 : 0);
