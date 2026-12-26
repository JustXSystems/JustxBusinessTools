-- Standalone On-Premise ERP Core Schema (IMS / BOS / Suite).
-- Runs ONLY on customer-hosted On-Premise MySQL databases (track: onprem-core).
-- Never executed on JBT SaaS (saas track).

CREATE TABLE IF NOT EXISTS onprem_instance (
  id TINYINT UNSIGNED NOT NULL,
  installation_id VARCHAR(64) NOT NULL,
  fingerprint_hash CHAR(64) NOT NULL,
  product VARCHAR(16) NOT NULL DEFAULT 'ims',
  organization_name VARCHAR(200) NOT NULL DEFAULT '',
  license_server_url VARCHAR(500) NOT NULL DEFAULT 'https://justxsystems.com',
  license_key_enc TEXT NULL,
  public_key_pem TEXT NULL,
  public_key_kid VARCHAR(64) NULL,
  smtp_config_enc TEXT NULL,
  webhook_config_enc TEXT NULL,
  branding_json JSON NULL,
  setup_completed_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_license_cache (
  id TINYINT UNSIGNED NOT NULL,
  license_id BIGINT UNSIGNED NULL,
  lease_token MEDIUMTEXT NULL,
  lease_json JSON NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'unactivated',
  valid_until TIMESTAMP NULL,
  grace_until TIMESTAMP NULL,
  last_online_verified_at TIMESTAMP NULL,
  max_seen_server_time TIMESTAMP NULL,
  last_error_code VARCHAR(64) NULL,
  last_error_message VARCHAR(500) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_tenants (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_name VARCHAR(200) NOT NULL,
  gstin VARCHAR(20) NULL,
  pan VARCHAR(16) NULL,
  state VARCHAR(80) NULL,
  state_code VARCHAR(4) NULL,
  address_line1 VARCHAR(255) NULL,
  address_line2 VARCHAR(255) NULL,
  email VARCHAR(180) NULL,
  phone VARCHAR(40) NULL,
  logo_url TEXT NULL,
  accent VARCHAR(32) NULL,
  bank_name VARCHAR(160) NULL,
  bank_branch VARCHAR(160) NULL,
  bank_account VARCHAR(80) NULL,
  bank_ifsc VARCHAR(24) NULL,
  bank_upi VARCHAR(120) NULL,
  quote_terms_json JSON NULL,
  document_footer_json JSON NULL,
  send_settings_json JSON NULL,
  show_gstin_on_quotation TINYINT(1) NULL,
  quote_numbering_json JSON NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_onprem_tenants_active (active, is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(190) NOT NULL,
  employee_id VARCHAR(64) NULL,
  name VARCHAR(160) NULL,
  phone VARCHAR(40) NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'staff',
  password_hash VARCHAR(255) NULL,
  is_local_admin TINYINT(1) NOT NULL DEFAULT 0,
  auth_source VARCHAR(20) NOT NULL DEFAULT 'local',
  sso_provider_id INT UNSIGNED NULL,
  external_subject VARCHAR(255) NULL,
  mfa_enabled TINYINT(1) NOT NULL DEFAULT 0,
  mfa_secret_enc TEXT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_onprem_users_email (email),
  UNIQUE KEY uq_onprem_users_employee_id (employee_id),
  KEY idx_onprem_users_sso (sso_provider_id, external_subject),
  KEY idx_onprem_users_active (active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_user_tenants (
  user_id INT UNSIGNED NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  role_override VARCHAR(20) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, tenant_id),
  KEY idx_onprem_user_tenants_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token_hash CHAR(64) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  active_tenant_id INT UNSIGNED NOT NULL,
  auth_method VARCHAR(24) NOT NULL DEFAULT 'local',
  license_verified_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_onprem_sessions_token (token_hash),
  KEY idx_onprem_sessions_user (user_id, revoked_at, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_sso_providers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(64) NOT NULL,
  name VARCHAR(160) NOT NULL,
  protocol VARCHAR(16) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  authz_mode VARCHAR(24) NOT NULL DEFAULT 'sso_synced',
  allow_jit_provisioning TINYINT(1) NOT NULL DEFAULT 1,
  default_role VARCHAR(20) NOT NULL DEFAULT 'viewer',
  default_tenant_id INT UNSIGNED NULL,
  config_json JSON NOT NULL,
  secrets_enc TEXT NULL,
  role_mapping_json JSON NULL,
  branch_mapping_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_onprem_sso_slug (slug),
  KEY idx_onprem_sso_enabled (enabled, is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_sso_states (
  state_key VARCHAR(128) NOT NULL,
  provider_id INT UNSIGNED NOT NULL,
  code_verifier VARCHAR(256) NULL,
  nonce VARCHAR(128) NULL,
  redirect_to VARCHAR(500) NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (state_key),
  KEY idx_onprem_sso_states_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id INT UNSIGNED NOT NULL DEFAULT 0,
  user_id INT UNSIGNED NULL,
  actor_email VARCHAR(190) NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id VARCHAR(120) NOT NULL,
  diff_json JSON NULL,
  ip VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_onprem_audit_tenant (tenant_id, created_at),
  KEY idx_onprem_audit_action (action, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id INT UNSIGNED NOT NULL,
  target_user_id INT UNSIGNED NULL,
  event_type VARCHAR(80) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'info',
  title VARCHAR(255) NOT NULL,
  body TEXT NULL,
  href VARCHAR(500) NULL,
  entity_type VARCHAR(80) NULL,
  entity_id VARCHAR(120) NULL,
  dedupe_key VARCHAR(180) NULL,
  meta_json JSON NULL,
  read_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_onprem_notif_tenant (tenant_id, created_at),
  KEY idx_onprem_notif_dedupe (tenant_id, dedupe_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_email_outbox (
  id CHAR(36) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  entity_type VARCHAR(80) NULL,
  entity_id VARCHAR(120) NULL,
  ref_no VARCHAR(120) NULL,
  to_addr VARCHAR(255) NOT NULL,
  cc_addr VARCHAR(500) NULL,
  subject VARCHAR(300) NOT NULL,
  body_text MEDIUMTEXT NULL,
  body_html MEDIUMTEXT NULL,
  filename VARCHAR(255) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  via VARCHAR(40) NOT NULL DEFAULT 'local',
  error_text VARCHAR(500) NULL,
  meta_json JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_onprem_outbox_tenant (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
