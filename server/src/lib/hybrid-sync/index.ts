export { shouldApplyRemote } from "./lww.js";
export {
  enqueueHybridChange,
  listPendingHybridOutbox,
  markHybridOutboxStatus,
  envelopeFromOutbox,
  type HybridDb,
  type HybridOutboxRecord,
} from "./outbox.js";
export { applyHybridChange } from "./apply.js";
export type {
  HybridApplyDecision,
  HybridChangeEnvelope,
  HybridEntityType,
  HybridItemPayload,
  HybridOp,
  HybridOrigin,
  HybridOutboxStatus,
  HybridPartyPayload,
} from "./types.js";

/** Detect local deployment origin for outbox tags. */
export function localHybridOrigin(): "saas" | "onprem" {
  return process.env.JBT_DEPLOYMENT === "onprem" || process.env.ONPREM_MODE === "1" ? "onprem" : "saas";
}
