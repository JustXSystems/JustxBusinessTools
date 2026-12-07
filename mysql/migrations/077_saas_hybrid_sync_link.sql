-- SaaS-only Hybrid sync link: which On-Prem install shares parties/items with a cloud profile (#175).

CREATE TABLE IF NOT EXISTS hybrid_sync_link (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id INT UNSIGNED NOT NULL,
  business_profile_id INT UNSIGNED NOT NULL,
  onprem_license_id BIGINT UNSIGNED NOT NULL,
  installation_id VARCHAR(64) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  entities_json JSON NOT NULL,
  last_pull_at DATETIME NULL,
  last_push_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_hybrid_link_inst (installation_id),
  KEY idx_hybrid_link_profile (business_profile_id),
  KEY idx_hybrid_link_license (onprem_license_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
