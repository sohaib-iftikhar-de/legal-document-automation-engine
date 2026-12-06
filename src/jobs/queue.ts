/**
 * Durable job queue in PostgreSQL.
 * A filing package (every form the firm files for one matter) is accepted immediately (202) and
 * processed by workers. Workers claim jobs with FOR UPDATE SKIP LOCKED, so any number of
 * workers can run side by side without two of them processing the same job.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "../db/db.js";
import { Refusal } from "../runtime/generate.js";
import type { LegalDocumentService } from "../service.js";

export interface PackageRequest {
  forms: string[];          // resolved from the matter when the job is accepted
  matter: unknown;
}

export interface Job {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  request: PackageRequest;
  result: { documents: { formId: string; documentId: string; revision: string }[] } | null;
  error: unknown;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

const toJob = (r: Record<string, unknown>): Job => ({
  id: r.id as string,
  status: r.status as Job["status"],
  request: r.request as PackageRequest,
  result: (r.result as Job["result"]) ?? null,
  error: r.error ?? null,
  attempts: r.attempts as number,
  createdAt: new Date(r.created_at as string).toISOString(),
  updatedAt: new Date(r.updated_at as string).toISOString(),
});

export class JobQueue {
  constructor(private db: Db, private service: LegalDocumentService) {}

  async enqueue(request: PackageRequest): Promise<Job> {
    const r = await this.db.query(`INSERT INTO jobs (id, status, request) VALUES ($1, 'queued', $2) RETURNING *`, [randomUUID(), request]);
    return toJob(r.rows[0]);
  }

  async get(id: string): Promise<Job | null> {
    const r = await this.db.query(`SELECT * FROM jobs WHERE id = $1`, [id]);
    return r.rowCount ? toJob(r.rows[0]) : null;
  }

  /** Atomically claim the oldest queued job, or null if there is none. */
  async claim(): Promise<Job | null> {
    const r = await this.db.query(`
      UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = now()
      WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`);
    return r.rowCount ? toJob(r.rows[0]) : null;
  }

  /** Jobs stuck in 'running' (worker crashed) go back to the queue. */
  async requeueStale(olderThanSeconds = 300): Promise<number> {
    const r = await this.db.query(
      `UPDATE jobs SET status = 'queued', updated_at = now()
       WHERE status = 'running' AND updated_at < now() - make_interval(secs => $1)`, [olderThanSeconds]);
    return r.rowCount ?? 0;
  }

  async process(job: Job): Promise<Job> {
    const documents: { formId: string; documentId: string; revision: string }[] = [];
    try {
      for (const formId of job.request.forms) {
        const { id, receipt } = await this.service.createDocument(formId, job.request.matter, { jobId: job.id });
        documents.push({ formId, documentId: id, revision: receipt.revision });
      }
      const r = await this.db.query(
        `UPDATE jobs SET status = 'succeeded', result = $2, updated_at = now() WHERE id = $1 RETURNING *`,
        [job.id, { documents }]);
      return toJob(r.rows[0]);
    } catch (e) {
      const error = e instanceof Refusal
        ? { code: e.code, message: e.message, details: e.details, completed: documents }
        : { code: "INTERNAL", message: (e as Error).message, completed: documents };
      const r = await this.db.query(`UPDATE jobs SET status = 'failed', error = $2, updated_at = now() WHERE id = $1 RETURNING *`, [job.id, error]);
      return toJob(r.rows[0]);
    }
  }

  /** Process queued jobs until stopped. */
  startWorker(pollMs: number): () => Promise<void> {
    let running = true;
    let current: Promise<unknown> = Promise.resolve();
    const loop = async () => {
      while (running) {
        const job = await this.claim().catch(() => null);
        if (!job) { await new Promise((r) => setTimeout(r, pollMs)); continue; }
        current = this.process(job);
        await current;
      }
    };
    const done = loop();
    return async () => { running = false; await current; await done; };
  }
}
