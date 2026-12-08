-- Vendor credit / AP debit notes reduce open bill balance (mirrors invoice credit_applied).
ALTER TABLE ims_bills
  ADD COLUMN credit_applied DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER amount_paid;
