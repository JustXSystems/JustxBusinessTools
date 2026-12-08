-- Track which SO billing milestones have already been invoiced (#178 re-bill guard).

ALTER TABLE ims_sales_orders
  ADD COLUMN billed_milestone_seqs_json JSON NULL AFTER progress_billed_pct;
