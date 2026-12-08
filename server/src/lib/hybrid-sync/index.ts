export { shouldApplyRemote } from "./lww.js";
export {
  enqueueHybridChange,
  listPendingHybridOutbox,
  markHybridOutboxStatus,
  summarizeHybridOutbox,
  envelopeFromOutbox,
  type HybridDb,
  type HybridOutboxRecord,
  type HybridOutboxSummary,
} from "./outbox.js";
export { applyHybridChange } from "./apply.js";
export {
  bomOpenDocPayload,
  enqueueOpenDocChange,
  invoiceOpenDocPayload,
  purchaseOrderOpenDocPayload,
  quotationOpenDocPayload,
  salesOrderOpenDocPayload,
} from "./open-doc.js";
export { hybridEntityGroup } from "./types.js";
export type {
  HybridApplyDecision,
  HybridChangeEnvelope,
  HybridEntityGroup,
  HybridEntityType,
  HybridItemPayload,
  HybridOpenDocPayload,
  HybridOp,
  HybridOrigin,
  HybridOutboxStatus,
  HybridPartyPayload,
} from "./types.js";

/** Detect local deployment origin for outbox tags. */
export function localHybridOrigin(): "saas" | "onprem" {
  return process.env.JBT_DEPLOYMENT === "onprem" || process.env.ONPREM_MODE === "1" ? "onprem" : "saas";
}
