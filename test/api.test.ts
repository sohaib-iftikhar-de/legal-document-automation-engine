/**
 * Integration: real PostgreSQL, real storage, the HTTP API.
 * Requires TEST_DATABASE_URL (default: postgres://postgres:postgres@localhost:5432/legaldocs_test).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/api/app.js";
import { tag } from "../src/build/tagger.js";
import { createDb, migrate, type Db } from "../src/db/db.js";
import { JobQueue } from "../src/jobs/queue.js";
import { sha256 } from "../src/ooxml.js";
import { LegalDocumentService } from "../src/service.js";
import { LocalBlobStore } from "../src/storage/blob-store.js";
import { built, clone, editPart, loadMatter, replaceVisibleText, reviseFooters, withPlan } from "./helpers.js";

// supertest only buffers text by default; collect binary .docx responses as a Buffer
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  stream.on("end", () => cb(null, Buffer.concat(chunks)));
};

const DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/legaldocs_test";
const FORMS = ["fl_divorce_200", "fl_divorce_201", "fl_all_family_140"];
const REVISIONS: Record<string, string> = { fl_divorce_200: "2026-09", fl_divorce_201: "2023-01", fl_all_family_140: "2025-07" };
let db: Db;
let dir: string;
let service: LegalDocumentService;
let queue: JobQueue;
let app: ReturnType<typeof createApp>;
const pierce = loadMatter("petitioner-limitations-supervised-pierce");
const benton = loadMatter("respondent-limited-schedule-benton");

beforeAll(async () => {
  db = createDb(DB_URL);
  await db.query("DROP TABLE IF EXISTS documents, jobs, form_versions CASCADE");
  await migrate(db);
  dir = mkdtempSync(join(tmpdir(), "legaldocs-"));
  service = new LegalDocumentService(db, new LocalBlobStore(dir));
  queue = new JobQueue(db, service);
  app = createApp(service, queue);
  for (const id of FORMS) {
    const b = built(id);
    await service.registry.register(b.source, b.tagged, b.record);
  }
});

afterAll(async () => {
  await db.end();
  rmSync(dir, { recursive: true, force: true });
});

describe("form approval: a built form is never used until a person approves it", () => {
  it("is not ready while every revision is pending", async () => {
    const r = await request(app).get("/v1/ready");
    expect(r.status).toBe(503);
    expect(r.body.forms.every((f: { reason: string }) => f.reason === "no approved revision")).toBe(true);
  });

  it("refuses to generate from an unapproved form", async () => {
    const r = await request(app).post("/v1/documents").send({ formId: "fl_divorce_201", matter: pierce });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("FORM_NOT_READY");
  });

  it("requires a named approver", async () => {
    const r = await request(app).post("/v1/forms/fl_divorce_201/versions/2023-01/approve").send({});
    expect(r.status).toBe(422);
  });

  it("approves, and is then ready", async () => {
    for (const id of FORMS) {
      const r = await request(app).post(`/v1/forms/${id}/versions/${REVISIONS[id]}/approve`).send({ approvedBy: "Test Reviewer" });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe("approved");
    }
    expect((await request(app).get("/v1/ready")).status).toBe(200);
  });

  it("approving twice is a conflict", async () => {
    const r = await request(app).post("/v1/forms/fl_divorce_200/versions/2026-09/approve").send({ approvedBy: "x" });
    expect(r.status).toBe(409);
  });

  it("lists the catalog with current revisions and attachments", async () => {
    const r = await request(app).get("/v1/forms");
    const pp = r.body.forms.find((f: { formId: string }) => f.formId === "fl_all_family_140");
    expect(pp).toMatchObject({ formNumber: "FL All Family 140", currentRevision: "2025-07", pendingRevisions: [] });
    expect(pp.attachments.map((a: { key: string }) => a.key)).toEqual(["A", "B", "C", "R"]);
  });
});

describe("matters and the field contract", () => {
  it("resolves the form set for a matter", async () => {
    const r = await request(app).post("/v1/form-sets/resolve").send({ matter: pierce });
    expect(r.status).toBe(200);
    expect(r.body.forms.map((f: { formId: string }) => f.formId)).toEqual(FORMS);
    expect(r.body.parentingPlanAttachments).toEqual({ A: true, B: false, C: true, R: true });
    const resp = await request(app).post("/v1/form-sets/resolve").send({ matter: benton });
    expect(resp.body.forms.map((f: { formId: string }) => f.formId)).toEqual(["fl_all_family_140"]);
  });

  it("publishes what is automated and what is left to the attorney and the court", async () => {
    const r = await request(app).get("/v1/forms/fl_all_family_140/fields");
    expect(r.body.built).toBe(true);
    expect(r.body.automated.length).toBe(30);
    expect(new Set(r.body.automated.map((f: { cls: string }) => f.cls))).toEqual(new Set(["DATA", "DERIVED"]));
    expect(r.body.manual.some((f: { cls: string }) => f.cls === "COURT")).toBe(true);
    expect(r.body.manual.some((f: { cls: string }) => f.cls === "ATTORNEY")).toBe(true);
  });

  it("names the Salesforce source of each automated field", async () => {
    const r = await request(app).get("/v1/forms/fl_divorce_200/fields");
    const sig = r.body.automated.find((f: { tag: string }) => f.tag === "signer_print_name");
    expect(sig.salesforce).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "representation.attorney.wsbaNumber", field: "Matters__c.Primary_Attorney__r.Bar_Number__c", status: "measured" }),
    ]));
    const county = r.body.automated.find((f: { tag: string }) => f.tag === "county");
    expect(county.salesforce).toEqual([expect.objectContaining({ field: "Matters__c.County__c", fillRateWA: "85%" })]);
  });

  it("reports the protection-order override when resolving the form set", async () => {
    const m = clone(pierce);
    m.parentingPlan.protectionOrderProceeding = true;
    const r = await request(app).post("/v1/form-sets/resolve").send({ matter: m });
    expect(r.body.parentingPlanAttachments).toEqual({ A: true, B: true, C: true, R: true });
    expect(r.body.parentingPlanAssemblyOverride).toBe("protection-order");
  });
});

describe("contract, limits, mapping, currency and classification", () => {
  it("the OpenAPI document lists exactly the routes the app serves", async () => {
    const served = new Set<string>();
    const stack = (app as unknown as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } }).router.stack;
    for (const layer of stack) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) served.add(`${m} ${layer.route.path.replace(/:(\w+)/g, "{$1}")}`);
    }
    const doc = (await request(app).get("/v1/openapi.json")).body;
    const listed = new Set(Object.entries(doc.paths as Record<string, Record<string, unknown>>).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p}`)));
    expect([...served].sort()).toEqual([...listed].sort());
  });

  it("declares its limitations", async () => {
    const r = await request(app).get("/v1/limitations");
    expect(r.status).toBe(200);
    expect(r.body.limitations.map((l: { limitation: string }) => l.limitation).join("\n")).toMatch(/No attorney has reviewed/);
  });

  it("publishes the Salesforce field map, with the reader marked as not built", async () => {
    const r = await request(app).get("/v1/mapping");
    expect(r.body.readerBuilt).toBe(false);
    expect(r.body.scope.washingtonMatters.count).toBe(647);
    expect(r.body.superseded.map((s: { field: string }) => s.field)).toContain("Matters__c.Bar_Number__c");
  });

  it("one form's detail: plan, rendering mode, revisions", async () => {
    const r = await request(app).get("/v1/forms/fl_all_family_140");
    expect(r.body).toMatchObject({ formNumber: "FL All Family 140", renderingMode: "A-docx", currentRevision: "2025-07" });
    expect(r.body.attachments.map((a: { key: string }) => a.key)).toEqual(["A", "B", "C", "R"]);
    expect((await request(app).get("/v1/forms/nope")).status).toBe(404);
  });

  it("form currency: every approved revision is the index's, against a saved (not live) snapshot", async () => {
    const r = await request(app).get("/v1/forms-currency");
    expect(r.body.snapshot.live).toBe(false);
    expect(r.body.current).toBe(true);
    expect(r.body.forms.map((f: { status: string }) => f.status)).toEqual(["current", "current", "current"]);
  });

  it("classifies an uploaded form file", async () => {
    const r = await request(app).post("/v1/forms/classify").set("content-type", "application/octet-stream").send(built("fl_divorce_201").source);
    expect(r.body).toMatchObject({ format: "docx", mode: "A-docx" });
    const empty = await request(app).post("/v1/forms/classify").set("content-type", "application/octet-stream").send(Buffer.alloc(0));
    expect(empty.status).toBe(400);
  });
});

describe("synchronous generation", () => {
  it("returns the document with its evidence in headers", async () => {
    const r = await request(app).post("/v1/documents").send({ formId: "fl_all_family_140", matter: pierce }).buffer(true).parse(binary);
    expect(r.status).toBe(201);
    expect(r.headers["content-type"]).toContain("wordprocessingml");
    expect(r.headers["content-disposition"]).toContain("FL_All_Family_140_M-2026-00103.docx");
    expect(r.headers["x-form-revision"]).toBe("2025-07");
    expect(r.headers["x-attachments-kept"]).toBe("A,C,R");
    expect(r.headers["x-attachments-removed"]).toBe("B");
    expect([r.headers["x-validation-content"], r.headers["x-validation-fidelity"], r.headers["x-validation-assertions"]]).toEqual(["pass", "pass", "pass"]);
    // the same evidence under the finer-grained header names
    expect(r.headers["x-assembly-kept"]).toBe("A,C,R");
    expect(r.headers["x-assembly-removed"]).toBe("B");
    expect(r.headers["x-assembly-override"]).toBe("none");
    expect([r.headers["x-validation-format"], r.headers["x-validation-structural-drift"], r.headers["x-validation-attachment-content"]]).toEqual(["pass", "pass", "pass"]);
    expect(r.headers["x-source-sha256"]).toBe(built("fl_all_family_140").record.sourceSha256);

    const id = r.headers["x-document-id"];
    const meta = await request(app).get(`/v1/documents/${id}`);
    expect(meta.body).toMatchObject({ formId: "fl_all_family_140", matterId: "M-2026-00103", revision: "2025-07" });
    expect(meta.body.receipt.outputSha256).toBe(r.headers["x-output-sha256"]);
    const content = await request(app).get(`/v1/documents/${id}/content`).buffer(true).parse(binary);
    expect(sha256(content.body)).toBe(r.headers["x-output-sha256"]);   // stored bytes = receipted bytes
    expect(sha256(r.body)).toBe(r.headers["x-output-sha256"]);
  });

  it("preview returns attachment decisions without creating a document", async () => {
    const before = (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
    const r = await request(app).post("/v1/documents/preview").send({ formId: "fl_all_family_140", matter: benton });
    expect(r.body.attachments.map((a: { key: string; included: boolean }) => `${a.key}${a.included ? "+" : "-"}`)).toEqual(["A+", "B+", "C-", "R-"]);
    expect((await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n).toBe(before);
  });

  it("422 names every problem in the matter", async () => {
    const m = clone(pierce);
    delete m.county;
    m.marriage.date = "20 June 2015";
    const r = await request(app).post("/v1/documents").send({ formId: "fl_divorce_201", matter: m });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("MATTER_INCOMPLETE");
    expect(r.body.error.details.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(["county", "marriage.date"]));
  });

  it("422 when the form does not apply to the matter", async () => {
    const r = await request(app).post("/v1/documents").send({ formId: "fl_divorce_200", matter: benton });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("FORM_NOT_APPLICABLE");
  });

  it("404 for an unknown form, 400 for broken JSON", async () => {
    expect((await request(app).post("/v1/documents").send({ formId: "nope", matter: pierce })).status).toBe(404);
    const bad = await request(app).post("/v1/documents").set("content-type", "application/json").send("{not json");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_JSON");
  });
});

describe("filing packages (durable job queue)", () => {
  it("resolves the form set, accepts with 202, and a worker generates every form", async () => {
    const r = await request(app).post("/v1/jobs").send({ matter: pierce });
    expect(r.status).toBe(202);
    expect(r.body.forms).toEqual(FORMS);
    const job = (await queue.claim())!;
    expect(job.id).toBe(r.body.jobId);
    await queue.process(job);
    const s = await request(app).get(`/v1/jobs/${r.body.jobId}`);
    expect(s.body.status).toBe("succeeded");
    expect(s.body.result.documents.map((d: { formId: string }) => d.formId)).toEqual(FORMS);
  });

  it("refuses an invalid matter up front instead of failing later in the worker", async () => {
    const r = await request(app).post("/v1/jobs").send({ matter: { matterId: "bad" } });
    expect(r.status).toBe(422);
  });

  it("parallel workers never claim the same job (FOR UPDATE SKIP LOCKED)", async () => {
    const ids = await Promise.all(Array.from({ length: 8 }, () => queue.enqueue({ forms: ["fl_all_family_140"], matter: benton }).then((j) => j.id)));
    const claimed = (await Promise.all(Array.from({ length: 12 }, () => queue.claim()))).filter(Boolean).map((j) => j!.id);
    expect(claimed.length).toBe(8);
    expect(new Set(claimed).size).toBe(8);
    expect([...claimed].sort()).toEqual([...ids].sort());
  });

  it("jobs left running by a crashed worker are re-queued", async () => {
    await db.query(`UPDATE jobs SET updated_at = now() - interval '1 hour' WHERE status = 'running'`);
    expect(await queue.requeueStale(300)).toBe(8);
  });
});

describe("court form revisions", () => {
  const pp = built("fl_all_family_140");
  const nextSource = reviseFooters(pp.source, "07/2025", "01/2027");

  it("a new court revision is registered as pending and does not change what is generated", async () => {
    const { tagged, record } = tag(nextSource, withPlan(pp.def, { revision: "2027-01" }).plan);
    const { version } = await service.registry.register(nextSource, tagged, record);
    expect(version.status).toBe("pending_approval");
    const r = await request(app).post("/v1/documents").send({ formId: "fl_all_family_140", matter: pierce });
    expect(r.headers["x-form-revision"]).toBe("2025-07");
  });

  it("after approval the new revision is used, and the old one can still be requested explicitly", async () => {
    await service.registry.approve("fl_all_family_140", "2027-01", "Test Reviewer");
    const latest = await request(app).post("/v1/documents").send({ formId: "fl_all_family_140", matter: pierce });
    expect(latest.headers["x-form-revision"]).toBe("2027-01");
    const old = await request(app).post("/v1/documents").send({ formId: "fl_all_family_140", matter: pierce, revision: "2025-07" });
    expect(old.headers["x-form-revision"]).toBe("2025-07");
  });

  it("the same revision label can never point at different content", async () => {
    const changed = editPart(pp.source, "word/document.xml", (x) => replaceVisibleText(x, "Parenting Plan", "Parenting  Plan", false));
    const { tagged, record } = tag(changed, pp.def.plan);
    await expect(service.registry.register(changed, tagged, record)).rejects.toThrow(/REVISION_CONFLICT/);
  });

  it("sabotage: a tagged form edited after the build is refused", async () => {
    const v = (await service.registry.get("fl_divorce_200", "2026-09"))!;
    writeFileSync(join(dir, v.taggedKey), Buffer.from("hand edited"));
    const r = await request(app).post("/v1/documents").send({ formId: "fl_divorce_200", matter: pierce });
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe("FORM_INTEGRITY");
    expect((await request(app).get("/v1/ready")).status).toBe(503);
  });
});

describe("API key", () => {
  it("is enforced on /v1 when configured; /health stays open", async () => {
    const secured = createApp(service, queue, { apiKey: "s3cret" });
    expect((await request(secured).get("/v1/forms")).status).toBe(401);
    expect((await request(secured).get("/v1/forms").set("x-api-key", "s3cret")).status).toBe(200);
    expect((await request(secured).get("/health")).status).toBe(200);
  });
});
