/**
 * Build-time pipeline: tag every official court form and register it.
 * A form whose revision in the footer does not match its plan is refused, so a new court
 * revision can never be filled with the old plan. New revisions are registered as
 * pending_approval; approve them through the API
 * (POST /v1/forms/:id/versions/:revision/approve) after reviewing the output.
 *
 *   npm run build:forms
 *   npm run build:forms -- --approve-as "Jane Reviewer"     # local development only
 */
import { readFileSync } from "node:fs";
import { tag } from "../build/tagger.js";
import { createDb, migrate } from "../db/db.js";
import { Registry } from "../db/registry.js";
import { CATALOG } from "../forms/catalog.js";
import { createBlobStore } from "../storage/blob-store.js";

const approveIdx = process.argv.indexOf("--approve-as");
const approver = approveIdx > 0 ? process.argv[approveIdx + 1] : undefined;

const db = createDb();
await migrate(db);
const registry = new Registry(db, createBlobStore());
let failed = false;

for (const def of Object.values(CATALOG)) {
  try {
    const source = readFileSync(def.plan.source);
    const { tagged, record } = tag(source, def.plan);
    const { version, created } = await registry.register(source, tagged, record);
    let status = version.status;
    if (approver && status === "pending_approval") status = (await registry.approve(version.formId, version.revision, approver)).status;
    console.log(`${def.plan.formNumber.padEnd(22)} ${record.revision}  ${created ? "registered" : "unchanged "}  ` +
      `${record.planSteps} steps / ${record.tags.length} fields  tagged=${record.taggedSha256.slice(0, 12)}  ${status}`);
  } catch (e) {
    failed = true;
    console.error(`${def.plan.formNumber} FAILED: ${(e as Error).message}`);
  }
}
await db.end();
process.exit(failed ? 1 : 0);
