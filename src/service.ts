/** Application service: ties the form registry, storage and the generation pipeline together. */
import { randomUUID } from "node:crypto";
import type { Db } from "./db/db.js";
import { Registry, RegistryError } from "./db/registry.js";
import { assemblyOverride, attachments, formSet } from "./domain/derivations.js";
import { CATALOG, getForm } from "./forms/catalog.js";
import { compareCurrency, loadSnapshot, type IndexSnapshot } from "./forms/currency.js";
import { salesforceSourcesFor } from "./mapping/salesforce.js";
import { checkApplies, checkMatter, generate, preview, Refusal, type Receipt } from "./runtime/generate.js";
import type { BlobStore } from "./storage/blob-store.js";

export interface StoredDocument {
  id: string;
  formId: string;
  revision: string;
  matterId: string;
  receipt: Receipt;
  createdAt: string;
}

export class LegalDocumentService {
  readonly registry: Registry;

  constructor(private db: Db, private blobs: BlobStore) {
    this.registry = new Registry(db, blobs);
  }

  form(formId: string) {
    const def = getForm(formId);
    if (!def) throw new Refusal("FORM_NOT_FOUND", `unknown form "${formId}"`, 404, { known: Object.keys(CATALOG) });
    return def;
  }

  /** Which forms the firm files for this matter, and which Parenting Plan attachments apply. */
  resolveFormSet(matterInput: unknown) {
    const m = checkMatter(matterInput);
    return {
      matterId: m.matterId,
      forms: formSet(m).map((f) => ({ ...f, formNumber: CATALOG[f.formId].plan.formNumber, title: CATALOG[f.formId].plan.title })),
      parentingPlanAttachments: m.parentingPlan ? attachments(m) : null,
      parentingPlanAssemblyOverride: assemblyOverride(m),
    };
  }

  /**
   * The field contract for one form: every field the engine fills (DATA from the matter,
   * DERIVED by a rule) and every field it deliberately leaves to a person (ATTORNEY,
   * COURT) or cannot fill yet (GAP).
   */
  async fieldContract(formId: string) {
    const def = this.form(formId);
    const v = await this.registry.resolve(formId);
    const fields = v
      ? v.buildRecord.fields
      : def.plan.steps.map((s) => ({ tag: "tag" in s ? s.tag : `${s.prefix}_*`, cls: s.cls, source: s.source, kind: s.kind }));
    return {
      formId,
      formNumber: def.plan.formNumber,
      revision: v?.revision ?? def.plan.revision,
      built: Boolean(v),
      // where each automated value would come from in Salesforce (see GET /v1/mapping)
      automated: fields.map((f) => ({
        ...f,
        salesforce: salesforceSourcesFor(f.source).map((e) => ({
          path: e.path,
          status: e.status,
          ...(e.salesforce ? { field: `${e.salesforce.object}.${e.salesforce.field}` } : {}),
          ...(e.label ? { label: e.label } : {}),
          ...(e.fillRateWA ? { fillRateWA: e.fillRateWA } : {}),
        })),
      })),
      manual: def.manual,
    };
  }

  /** One form: what it is, how it is filled, its attachments and every registered revision. */
  async formDetail(formId: string) {
    const def = this.form(formId);
    const versions = await this.registry.versions(formId);
    return {
      formId,
      formNumber: def.plan.formNumber,
      title: def.plan.title,
      planRevision: def.plan.revision,
      currentRevision: versions.find((v) => v.status === "approved")?.revision ?? null,
      renderingMode: versions[0]?.buildRecord.renderingMode ?? null,
      planSteps: def.plan.steps.length,
      attachments: def.attachments.map((a) => ({ key: a.key, title: a.heading })),
      versions: versions.map((v) => ({
        revision: v.revision, status: v.status, sourceSha256: v.sourceSha256, taggedSha256: v.taggedSha256,
        fields: v.buildRecord.tags.length, approvedBy: v.approvedBy, approvedAt: v.approvedAt, createdAt: v.createdAt,
      })),
    };
  }

  /** Held (approved) revisions against the courts index. Newer revisions are reported, never published. */
  async currency(snapshot: IndexSnapshot = loadSnapshot()) {
    const held = await Promise.all(Object.values(CATALOG).map(async (f) => ({
      formId: f.plan.formId,
      formNumber: f.plan.formNumber,
      revision: (await this.registry.resolve(f.plan.formId))?.revision ?? null,
    })));
    return compareCurrency(held, snapshot);
  }

  previewDocument(formId: string, matterInput: unknown) {
    return preview(this.form(formId), checkMatter(matterInput));
  }

  /** Generate, store and return one document. */
  async createDocument(formId: string, matterInput: unknown, opts: { revision?: string; jobId?: string } = {}) {
    const def = this.form(formId);
    const m = checkMatter(matterInput);                    // refuse before touching storage
    checkApplies(def, m);
    const version = await this.registry.resolve(formId, opts.revision);
    if (!version) {
      throw new Refusal("FORM_NOT_READY", opts.revision
        ? `${formId} revision ${opts.revision} is not approved`
        : `${formId} has no approved revision`, 503);
    }
    let files: { source: Buffer; tagged: Buffer };
    try {
      files = await this.registry.load(version);
    } catch (e) {
      if (e instanceof RegistryError) throw new Refusal(e.code, e.message, 500);
      throw e;
    }
    const { document, receipt } = generate(def, m, { ...files, record: version.buildRecord });

    const id = randomUUID();
    const key = `documents/${m.matterId}/${id}.docx`;
    await this.blobs.put(key, document, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    await this.db.query(
      `INSERT INTO documents (id, form_id, revision, matter_id, job_id, output_key, output_sha256, receipt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, formId, version.revision, m.matterId, opts.jobId ?? null, key, receipt.outputSha256, receipt],
    );
    return { id, document, receipt };
  }

  async getDocument(id: string): Promise<StoredDocument | null> {
    const r = await this.db.query(`SELECT * FROM documents WHERE id = $1`, [id]);
    if (!r.rowCount) return null;
    const d = r.rows[0];
    return { id: d.id, formId: d.form_id, revision: d.revision, matterId: d.matter_id, receipt: d.receipt, createdAt: new Date(d.created_at).toISOString() };
  }

  async getDocumentContent(id: string): Promise<Buffer | null> {
    const r = await this.db.query(`SELECT output_key FROM documents WHERE id = $1`, [id]);
    return r.rowCount ? this.blobs.get(r.rows[0].output_key) : null;
  }

  async readiness() {
    const forms = await Promise.all(Object.keys(CATALOG).map(async (id) => {
      const v = await this.registry.resolve(id);
      if (!v) return { formId: id, ready: false, reason: "no approved revision" };
      try {
        await this.registry.load(v);
        return { formId: id, ready: true, revision: v.revision };
      } catch (e) {
        return { formId: id, ready: false, reason: (e as Error).message };
      }
    }));
    return { ready: forms.every((f) => f.ready), forms };
  }
}
