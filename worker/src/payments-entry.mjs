import { WorkerEntrypoint } from "cloudflare:workers";
import { reconcilePage } from "./payments-live.mjs";
export { default } from "./payments-live.mjs";

export class PaymentAudit extends WorkerEntrypoint {
  run() { return reconcilePage(this.env); }
}
