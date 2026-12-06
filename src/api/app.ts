/**
 * REST API. Errors are always JSON: { error: { code, message, details? } }.
 * Generated documents carry their evidence in response headers.
 */
import express, { type NextFunction, type Request, type Response } from "express";
import { classifyForm } from "../build/classify.js";
import { RegistryError } from "../db/registry.js";
import { CATALOG } from "../forms/catalog.js";
import type { JobQueue } from "../jobs/queue.js";
import { checkMatter, Refusal } from "../runtime/generate.js";
import { PAGE_SETUP_PROBLEM } from "../runtime/validate.js";
import { formSet } from "../domain/derivations.js";
import { LIMITATIONS } from "../limitations.js";
import {
  NOT_ON_MATTERS, READINESS_GATES, SALESFORCE_MAP, SALESFORCE_SCOPE, SALESFORCE_SUPERSEDED, TRANSLATIONS,
} from "../mapping/salesforce.js";
import type { LegalDocumentService } from "../service.js";
import { OPENAPI } from "./openapi.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const asyncRoute = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(service: LegalDocumentService, queue: JobQueue, opts: { apiKey?: string } = {}) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => { res.json({ status: "ok" }); });

  if (opts.apiKey) {
    app.use("/v1", (req, res, next) => {
      if (req.get("x-api-key") !== opts.apiKey) {
        res.status(401).json({ error: { code: "UNAUTHORIZED", message: "missing or wrong x-api-key" } });
        return;
      }
      next();
    });
  }

  app.get("/v1/ready", asyncRoute(async (_req, res) => {
    const r = await service.readiness();
    res.status(r.ready ? 200 : 503).json(r);
  }));

  // ---------------------------------------------------------------- contract and declared limits
  app.get("/v1/openapi.json", (_req, res) => { res.json(OPENAPI); });
  app.get("/v1/limitations", (_req, res) => { res.json({ limitations: LIMITATIONS }); });

  /** Salesforce -> canonical matter. Documented evidence; the reader that applies it is not built yet. */
  app.get("/v1/mapping", (_req, res) => {
    res.json({
      readerBuilt: false,
      scope: SALESFORCE_SCOPE,
      entries: SALESFORCE_MAP,
      superseded: SALESFORCE_SUPERSEDED,
      notOnMatters: NOT_ON_MATTERS,
      readinessGates: READINESS_GATES,
      translations: TRANSLATIONS,
    });
  });

  // ---------------------------------------------------------------- forms
  app.get("/v1/forms-currency", asyncRoute(async (_req, res) => {
    res.json(await service.currency());
  }));

  // Onboarding: how can this court form be filled? Send the file as the raw body.
  app.post("/v1/forms/classify", express.raw({ type: () => true, limit: "25mb" }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      throw new Refusal("FILE_REQUIRED", "send the form file as the request body (application/octet-stream)", 400);
    }
    res.json(classifyForm(req.body));
  });

  app.get("/v1/forms", asyncRoute(async (_req, res) => {
    const list = await Promise.all(Object.values(CATALOG).map(async (f) => {
      const versions = await service.registry.versions(f.plan.formId);
      return {
        formId: f.plan.formId,
        formNumber: f.plan.formNumber,
        title: f.plan.title,
        currentRevision: versions.find((v) => v.status === "approved")?.revision ?? null,
        pendingRevisions: versions.filter((v) => v.status === "pending_approval").map((v) => v.revision),
        attachments: f.attachments.map((a) => ({ key: a.key, title: a.heading })),
      };
    }));
    res.json({ forms: list });
  }));

  app.get("/v1/forms/:id", asyncRoute(async (req, res) => {
    res.json(await service.formDetail(req.params.id as string));
  }));

  app.get("/v1/forms/:id/versions", asyncRoute(async (req, res) => {
    service.form(req.params.id as string);
    const versions = await service.registry.versions(req.params.id as string);
    res.json({ versions: versions.map(({ buildRecord, ...v }) => ({ ...v, planSteps: buildRecord.planSteps, tags: buildRecord.tags.length })) });
  }));

  /** What the engine fills on this form, and what it leaves to the attorney or the court. */
  app.get("/v1/forms/:id/fields", asyncRoute(async (req, res) => {
    res.json(await service.fieldContract(req.params.id as string));
  }));

  // A person approves a new form revision before it can be used. Never automatic.
  app.post("/v1/forms/:id/versions/:revision/approve", asyncRoute(async (req, res) => {
    const approvedBy = typeof req.body?.approvedBy === "string" ? req.body.approvedBy.trim() : "";
    if (!approvedBy) throw new Refusal("APPROVER_REQUIRED", "approvedBy is required", 422);
    const v = await service.registry.approve(req.params.id as string, req.params.revision as string, approvedBy);
    res.json({ formId: v.formId, revision: v.revision, status: v.status, approvedBy: v.approvedBy, approvedAt: v.approvedAt });
  }));

  // ---------------------------------------------------------------- matters
  app.post("/v1/form-sets/resolve", asyncRoute(async (req, res) => {
    res.json(service.resolveFormSet(req.body?.matter));
  }));

  // ---------------------------------------------------------------- documents
  app.post("/v1/documents/preview", asyncRoute(async (req, res) => {
    res.json(service.previewDocument(String(req.body?.formId ?? ""), req.body?.matter));
  }));

  // synchronous: one form, returned directly
  app.post("/v1/documents", asyncRoute(async (req, res) => {
    const { formId, matter, revision } = req.body ?? {};
    const { id, document, receipt } = await service.createDocument(String(formId ?? ""), matter, { revision });
    const verdict = (layer: string) => receipt.validation.find((v) => v.layer === layer);
    const result = (layer: string) => (verdict(layer)?.ok ? "pass" : "fail");
    const fidelityProblems = verdict("fidelity")?.problems ?? [];
    const kept = receipt.attachmentsKept.join(",") || "none";
    const removed = receipt.attachmentsRemoved.join(",") || "none";
    res.status(201)
      .set({
        "Content-Type": DOCX,
        "Content-Disposition": `attachment; filename="${receipt.formNumber.replace(/ /g, "_")}_${receipt.matterId}.docx"`,
        Location: `/v1/documents/${id}`,
        "X-Document-Id": id,
        "X-Receipt-Id": receipt.receiptId,
        "X-Form-Revision": receipt.revision,
        "X-Attachments-Kept": kept,
        "X-Attachments-Removed": removed,
        "X-Assembly-Kept": kept,
        "X-Assembly-Removed": removed,
        "X-Assembly-Override": receipt.assemblyOverride ?? "none",
        "X-Validation-Content": result("content"),
        "X-Validation-Fidelity": result("fidelity"),
        "X-Validation-Assertions": result("assertions"),
        // finer-grained names for the same verdicts: fidelity split into format and structural drift
        "X-Validation-Format": fidelityProblems.includes(PAGE_SETUP_PROBLEM) ? "fail" : "pass",
        "X-Validation-Structural-Drift": fidelityProblems.some((p) => p !== PAGE_SETUP_PROBLEM) ? "fail" : "pass",
        "X-Validation-Attachment-Content": result("assertions"),
        "X-Source-Sha256": receipt.sourceSha256,
        "X-Output-Sha256": receipt.outputSha256,
      })
      .send(document);
  }));

  app.get("/v1/documents/:id", asyncRoute(async (req, res) => {
    const d = await service.getDocument(req.params.id as string);
    if (!d) throw new Refusal("DOCUMENT_NOT_FOUND", "no such document", 404);
    res.json(d);
  }));

  app.get("/v1/documents/:id/content", asyncRoute(async (req, res) => {
    const buf = await service.getDocumentContent(req.params.id as string);
    if (!buf) throw new Refusal("DOCUMENT_NOT_FOUND", "no such document", 404);
    res.set("Content-Type", DOCX).send(buf);
  }));

  // ---------------------------------------------------------------- jobs (filing packages)
  // The package is the whole form set for the matter, resolved now, so the job records
  // exactly which forms were due when it was accepted.
  app.post("/v1/jobs", asyncRoute(async (req, res) => {
    const m = checkMatter(req.body?.matter);                // refuse a bad matter now, not later in the worker
    const forms = formSet(m).map((f) => f.formId);
    if (!forms.length) throw new Refusal("NOTHING_TO_FILE", "no form in the catalog applies to this matter", 422);
    const job = await queue.enqueue({ forms, matter: req.body.matter });
    res.status(202).set("Location", `/v1/jobs/${job.id}`).json({ jobId: job.id, status: job.status, forms });
  }));

  app.get("/v1/jobs/:id", asyncRoute(async (req, res) => {
    const job = await queue.get(req.params.id as string);
    if (!job) throw new Refusal("JOB_NOT_FOUND", "no such job", 404);
    const { request, ...rest } = job;
    res.json({ ...rest, forms: request.forms });
  }));

  // ---------------------------------------------------------------- errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Refusal) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    } else if (err instanceof RegistryError) {
      const status = err.code === "NOT_FOUND" ? 404 : err.code === "NOT_PENDING" ? 409 : 500;
      res.status(status).json({ error: { code: err.code, message: err.message } });
    } else if ((err as { type?: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "INVALID_JSON", message: "request body is not valid JSON" } });
    } else {
      console.error(err);
      res.status(500).json({ error: { code: "INTERNAL", message: "unexpected error" } });
    }
  });

  return app;
}
