import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LocalBlobStore, S3BlobStore, type BlobStore } from "../src/storage/blob-store.js";

async function roundTrip(store: BlobStore) {
  const body = Buffer.from(`hello ${Date.now()}`);
  await store.put("documents/M-2026-00001/test.docx", body);
  expect(await store.exists("documents/M-2026-00001/test.docx")).toBe(true);
  expect(await store.exists("documents/M-2026-00001/missing.docx")).toBe(false);
  expect((await store.get("documents/M-2026-00001/test.docx")).equals(body)).toBe(true);
}

describe("local blob store", () => {
  it("round-trips and refuses path traversal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "blobs-"));
    const store = new LocalBlobStore(dir);
    await roundTrip(store);
    await expect(store.put("../escape.txt", Buffer.from("x"))).rejects.toThrow(/invalid key/);
    rmSync(dir, { recursive: true, force: true });
  });
});

// Runs against any S3-compatible endpoint, e.g. MinIO or moto_server:
//   S3_TEST_ENDPOINT=http://localhost:5000 AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=x npm test
describe.skipIf(!process.env.S3_TEST_ENDPOINT)("S3 blob store", () => {
  it("creates the bucket on first use and round-trips", async () => {
    await roundTrip(new S3BlobStore(`legaldocs-test-${Date.now()}`, process.env.S3_TEST_ENDPOINT));
  });
});
