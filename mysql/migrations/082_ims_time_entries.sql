-- Billable time entries → tax invoice (#215).

CREATE TABLE IF NOT EXISTS ims_time_entries (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  entry_date DATE NOT NULL,
  customer_id CHAR(36) NULL,
  customer_name VARCHAR(200) NOT NULL,
  project_name VARCHAR(200) NULL,
  task_name VARCHAR(200) NULL,
  description VARCHAR(500) NULL,
  hours DECIMAL(8, 2) NOT NULL,
  rate DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
  gst_rate DECIMAL(5, 2) NOT NULL DEFAULT 18.00,
  billable TINYINT(1) NOT NULL DEFAULT 1,
  invoice_id CHAR(36) NULL,
  billed_at TIMESTAMP NULL,
  user_id INT UNSIGNED NULL,
  user_name VARCHAR(120) NULL,
  created_by INT UNSIGNED NULL,
  created_by_name VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ims_time_unbilled (tenant_id, billable, invoice_id, entry_date),
  KEY idx_ims_time_customer (tenant_id, customer_id, entry_date),
  KEY idx_ims_time_invoice (tenant_id, invoice_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
