-- Supplier on-account advances + apply to bills (mirrors AR advance_applied).
ALTER TABLE ims_bills
  ADD COLUMN advance_applied DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER credit_applied;

ALTER TABLE ims_payments
  ADD COLUMN applied_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER tds_amount;
