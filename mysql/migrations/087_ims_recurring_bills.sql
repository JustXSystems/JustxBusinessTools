-- Recurring supplier bill profiles (mirror ims_recurring_invoices for AP).

CREATE TABLE IF NOT EXISTS ims_recurring_bills (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  profile_name VARCHAR(160) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'active',
  frequency VARCHAR(12) NOT NULL DEFAULT 'months',
  repeat_every SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  start_on DATE NOT NULL,
  next_run_on DATE NOT NULL,
  end_on DATE NULL,
  auto_approve TINYINT(1) NOT NULL DEFAULT 0,
  supplier_id CHAR(36) NULL,
  supplier_name VARCHAR(200) NOT NULL,
  category VARCHAR(60) NULL,
  `lines` JSON NOT NULL,
  payment_terms_days SMALLINT UNSIGNED NULL,
  notes TEXT NULL,
  last_run_on DATE NULL,
  last_bill_id CHAR(36) NULL,
  last_bill_no VARCHAR(48) NULL,
  run_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NULL,
  created_by_name VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ims_recur_bill_due (tenant_id, status, next_run_on),
  KEY idx_ims_recur_bill_supplier (tenant_id, supplier_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE ims_bills
  ADD COLUMN recurring_id CHAR(36) NULL AFTER run_id,
  ADD KEY idx_ims_bill_recur (tenant_id, recurring_id);
