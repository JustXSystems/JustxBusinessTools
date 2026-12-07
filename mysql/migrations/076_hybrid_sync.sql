-- Selective Hybrid sync foundation (#175).
-- Durable outbox + applied cursors on both SaaS and On-Prem (shared-erp track).
-- Parties + item master only; invoices/stock stay local. Link/enable table is SaaS-only (077).

CREATE TABLE IF NOT EXISTS hybrid_sync_outbox (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  entity_type VARCHAR(24) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  op VARCHAR(12) NOT NULL,
  payload_json JSON NOT NULL,
  row_updated_at DATETIME(3) NOT NULL,
  origin VARCHAR(24) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(1024) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_hybrid_outbox_poll (status, created_at),
  KEY idx_hybrid_outbox_entity (tenant_id, entity_type, entity_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hybrid_sync_applied (
  tenant_id INT UNSIGNED NOT NULL,
  entity_type VARCHAR(24) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  source_origin VARCHAR(24) NOT NULL,
  source_updated_at DATETIME(3) NOT NULL,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, entity_type, entity_id, source_origin)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
