-- Chrome-style Slim Online ERP Installation Kit Control Plane tables (JBT SaaS).
-- Tracks short-lived signed bootstrap tokens and live installer telemetry events.

CREATE TABLE IF NOT EXISTS onprem_installer_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token_prefix VARCHAR(24) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  organization_id INT UNSIGNED NOT NULL,
  business_profile_id INT UNSIGNED NOT NULL,
  created_by_user_id INT UNSIGNED NULL,
  product VARCHAR(16) NOT NULL,
  license_id BIGINT UNSIGNED NULL,
  license_key_enc TEXT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'issued',
  current_stage VARCHAR(64) NULL,
  progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
  target_os VARCHAR(32) NULL,
  target_arch VARCHAR(32) NULL,
  target_hostname VARCHAR(255) NULL,
  installed_url VARCHAR(500) NULL,
  last_error VARCHAR(500) NULL,
  expires_at TIMESTAMP NOT NULL,
  consumed_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_onprem_installer_token_hash (token_hash),
  KEY idx_onprem_installer_org (organization_id, created_at),
  KEY idx_onprem_installer_status (status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_installer_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token_id BIGINT UNSIGNED NOT NULL,
  stage VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'info',
  progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
  message VARCHAR(500) NULL,
  detail_json JSON NULL,
  ip VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_onprem_installer_events_token (token_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
