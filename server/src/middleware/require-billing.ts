import type { RequestHandler } from "express";
import { roleAllows } from "../lib/roles/matrix.js";
import { getActiveRole } from "../lib/request-context.js";

/**
 * Require Owner/Admin `billing` capability for subscription mutators
 * (checkout, cancel, trial, UPI claims). Honors Super Admin act-as role.
 */
export const requireBilling: RequestHandler = async (_req, res, next) => {
  try {
    const role = getActiveRole();
    const ok = await roleAllows(role, "billing");
    if (!ok) {
      res.status(403).json({
        error: "Only organization Owners or Admins can manage billing and subscriptions.",
        code: "BILLING_FORBIDDEN",
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
};
