-- Quote / SO progress-billing milestones (#178).
-- pct preferred (0–100); optional amount for fixed milestone bills.
-- progress_billed_pct on SO tracks cumulative progress invoices.

ALTER TABLE ims_quotations
  ADD COLUMN billing_milestones_json JSON NULL AFTER notes;

ALTER TABLE ims_sales_orders
  ADD COLUMN billing_milestones_json JSON NULL AFTER terms,
  ADD COLUMN progress_billed_pct DECIMAL(5, 2) NOT NULL DEFAULT 0 AFTER billing_milestones_json;
