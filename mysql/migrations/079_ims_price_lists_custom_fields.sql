-- Sales price lists + custom fields foundation (#180).
-- Batch IRP uses existing invoice IRN columns; no schema change there.

CREATE TABLE IF NOT EXISTS ims_price_lists (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  code VARCHAR(40) NULL,
  name VARCHAR(200) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'INR',
  active TINYINT(1) NOT NULL DEFAULT 1,
  notes VARCHAR(1000) NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ims_price_lists_tenant (tenant_id, active, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ims_price_list_lines (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  price_list_id CHAR(36) NOT NULL,
  item_id CHAR(36) NOT NULL,
  sku VARCHAR(64) NULL,
  rate DECIMAL(14, 4) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ims_pll_item (tenant_id, price_list_id, item_id),
  KEY idx_ims_pll_list (tenant_id, price_list_id, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE ims_parties
  ADD COLUMN price_list_id CHAR(36) NULL AFTER tags;

CREATE TABLE IF NOT EXISTS ims_custom_field_defs (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  entity VARCHAR(24) NOT NULL,
  field_key VARCHAR(64) NOT NULL,
  label VARCHAR(120) NOT NULL,
  field_type VARCHAR(16) NOT NULL DEFAULT 'text',
  required TINYINT(1) NOT NULL DEFAULT 0,
  show_on_doc TINYINT(1) NOT NULL DEFAULT 0,
  sort_no INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ims_cfd (tenant_id, entity, field_key),
  KEY idx_ims_cfd_entity (tenant_id, entity, active, sort_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE ims_parties
  ADD COLUMN custom_fields_json JSON NULL AFTER price_list_id;

ALTER TABLE ims_invoices
  ADD COLUMN custom_fields_json JSON NULL AFTER notes;

ALTER TABLE ims_quotations
  ADD COLUMN custom_fields_json JSON NULL AFTER billing_milestones_json;
