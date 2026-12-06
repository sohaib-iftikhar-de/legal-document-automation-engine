/**
 * Form registry. A new revision is registered as `pending_approval` and is NEVER
 * used for generation until a person approves it. Older approved revisions stay
 * available so past documents can be regenerated exactly.
 */
import type { BuildRecord } from "../build/tagger.js";
import { sha256 } from "../ooxml.js";
import type { BlobStore } from "../storage/blob-store.js";
import type { Db } from "./db.js";

export interface FormVersion {
  formId: string;
  revision: string;
  status: "pending_approval" | "approved" | "retired";
  sourceSha256: string;
  taggedSha256: string;
  sourceKey: string;
  taggedKey: string;
  buildRecord: BuildRecord;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
}

const row = (r: Record<string, unknown>): FormVersion => ({
  formId: r.form_id as string,
  revision: r.revision as string,
  status: r.status as FormVersion["status"],
  sourceSha256: r.source_sha256 as string,
  taggedSha256: r.tagged_sha256 as string,
  sourceKey: r.source_key as string,
  taggedKey: r.tagged_key as string,
  buildRecord: r.build_record as BuildRecord,
  createdAt: new Date(r.created_at as string).toISOString(),
  approvedAt: r.approved_at ? new Date(r.approved_at as string).toISOString() : null,
  approvedBy: (r.approved_by as string) ?? null,
});

export class RegistryError extends Error {
  constructor(public code: string, message: string) {
    super(`${code}: ${message}`);
  }
}

export class Registry {
  constructor(private db: Db, private blobs: BlobStore) {}

  /** Register a freshly built form. Idempotent for identical builds. */
  async register(source: Buffer, tagged: Buffer, record: BuildRecord): Promise<{ version: FormVersion; created: boolean }> {
    const existing = await this.get(record.formId, record.revision);
    if (existing) {
      if (existing.sourceSha256 !== record.sourceSha256) {
        // the same revision label must never point at different content
        throw new RegistryError("REVISION_CONFLICT", `${record.formId} ${record.revision} already registered with a different source; publish a new revision`);
      }
      return { version: existing, created: false };
    }
    const base = `forms/${record.formId}/${record.revision}`;
    const sourceKey = `${base}/source.docx`;
    const taggedKey = `${base}/tagged.docx`;
    await this.blobs.put(sourceKey, source);
    await this.blobs.put(taggedKey, tagged);
    const r = await this.db.query(
      `INSERT INTO form_versions (form_id, revision, status, source_sha256, tagged_sha256, source_key, tagged_key, build_record)
       VALUES ($1, $2, 'pending_approval', $3, $4, $5, $6, $7) RETURNING *`,
      [record.formId, record.revision, record.sourceSha256, record.taggedSha256, sourceKey, taggedKey, record],
    );
    return { version: row(r.rows[0]), created: true };
  }

  async approve(formId: string, revision: string, approvedBy: string): Promise<FormVersion> {
    const r = await this.db.query(
      `UPDATE form_versions SET status = 'approved', approved_at = now(), approved_by = $3
       WHERE form_id = $1 AND revision = $2 AND status = 'pending_approval' RETURNING *`,
      [formId, revision, approvedBy],
    );
    if (!r.rowCount) {
      const v = await this.get(formId, revision);
      if (!v) throw new RegistryError("NOT_FOUND", `${formId} ${revision} is not registered`);
      throw new RegistryError("NOT_PENDING", `${formId} ${revision} is ${v.status}`);
    }
    return row(r.rows[0]);
  }

  async get(formId: string, revision: string): Promise<FormVersion | null> {
    const r = await this.db.query(`SELECT * FROM form_versions WHERE form_id = $1 AND revision = $2`, [formId, revision]);
    return r.rowCount ? row(r.rows[0]) : null;
  }

  async versions(formId: string): Promise<FormVersion[]> {
    const r = await this.db.query(`SELECT * FROM form_versions WHERE form_id = $1 ORDER BY revision DESC`, [formId]);
    return r.rows.map(row);
  }

  /** The version generation uses: the requested one, or the latest APPROVED one. */
  async resolve(formId: string, revision?: string): Promise<FormVersion | null> {
    const r = revision
      ? await this.db.query(`SELECT * FROM form_versions WHERE form_id = $1 AND revision = $2 AND status = 'approved'`, [formId, revision])
      : await this.db.query(`SELECT * FROM form_versions WHERE form_id = $1 AND status = 'approved' ORDER BY revision DESC LIMIT 1`, [formId]);
    return r.rowCount ? row(r.rows[0]) : null;
  }

  /** Load form files and prove they are exactly what was built and approved. */
  async load(v: FormVersion): Promise<{ source: Buffer; tagged: Buffer }> {
    const [source, tagged] = await Promise.all([this.blobs.get(v.sourceKey), this.blobs.get(v.taggedKey)]);
    if (sha256(source) !== v.sourceSha256) throw new RegistryError("FORM_INTEGRITY", `${v.formId} ${v.revision}: source file does not match its recorded hash`);
    if (sha256(tagged) !== v.taggedSha256) throw new RegistryError("FORM_INTEGRITY", `${v.formId} ${v.revision}: tagged form was modified after the build`);
    return { source, tagged };
  }
}
