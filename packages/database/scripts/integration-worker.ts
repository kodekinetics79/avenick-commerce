import { randomUUID } from "node:crypto";
import { expireUnpaidBankTransferOrders } from "../src/services/admin-operations";
import { runGovernedIntegrationWorkerOnce } from "../src/services/integration-worker";

const workerId = process.env.INTEGRATION_WORKER_ID ?? `integration-${randomUUID()}`;
const pollMs = Math.max(500, Number(process.env.INTEGRATION_POLL_MS ?? 2000));
const expiryEveryMs = 60 * 60 * 1000;
let nextExpiry = 0;
let stopping = false;
process.on("SIGTERM", () => { stopping = true; });
process.on("SIGINT", () => { stopping = true; });

while (!stopping) {
  await runGovernedIntegrationWorkerOnce(workerId).catch((error) => console.error("integration worker cycle failed", error));
  if (Date.now() >= nextExpiry) {
    nextExpiry = Date.now() + expiryEveryMs;
    await expireUnpaidBankTransferOrders().catch((error) => console.error("bank transfer expiry failed", error));
  }
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}
