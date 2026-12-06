export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/legaldocs",
  // "local" stores blobs under STORAGE_DIR; "s3" uses any S3-compatible store (AWS S3, MinIO)
  storage: (process.env.STORAGE ?? "local") as "local" | "s3",
  storageDir: process.env.STORAGE_DIR ?? "storage",
  s3: {
    bucket: process.env.S3_BUCKET ?? "legaldocs",
    endpoint: process.env.S3_ENDPOINT,            // e.g. http://localhost:9000 for MinIO
    region: process.env.AWS_REGION ?? "us-east-1",
  },
  apiKey: process.env.API_KEY,                    // optional: require x-api-key when set
  workerPollMs: Number(process.env.WORKER_POLL_MS ?? 500),
  runWorker: process.env.RUN_WORKER !== "false",
};
