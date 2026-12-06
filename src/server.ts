import { createApp } from "./api/app.js";
import { config } from "./config.js";
import { createDb, migrate } from "./db/db.js";
import { JobQueue } from "./jobs/queue.js";
import { LegalDocumentService } from "./service.js";
import { createBlobStore } from "./storage/blob-store.js";

const db = createDb();
await migrate(db);
const service = new LegalDocumentService(db, createBlobStore());
const queue = new JobQueue(db, service);
await queue.requeueStale();

const server = createApp(service, queue, { apiKey: config.apiKey }).listen(config.port);
server.on("error", (e) => {               // fail loudly if the port is taken; never print a success banner
  console.error(`could not start: ${e.message}`);
  process.exit(1);
});
server.on("listening", () => console.log(`legal-document-automation-engine listening on :${config.port} (storage: ${config.storage})`));

const stopWorker = config.runWorker ? queue.startWorker(config.workerPollMs) : async () => {};

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    server.close();
    await stopWorker();
    await db.end();
    process.exit(0);
  });
}
