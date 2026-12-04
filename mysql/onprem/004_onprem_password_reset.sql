-- On-Premise password recovery: one-time, short-lived reset links.
-- Track: onprem-core (runs only on customer-hosted On-Premise MySQL databases).
-- Only the SHA-256 of a token is stored; the token itself exists only in the emailed / handed-over link.

CREATE TABLE IF NOT EXISTS onprem_password_resets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  channel VARCHAR(16) NOT NULL DEFAULT 'email',
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP NULL,
  revoked_at TIMESTAMP NULL,
  failed_attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  requested_ip VARCHAR(64) NULL,
  created_by_user_id INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_onprem_pwreset_token (token_hash),
  KEY idx_onprem_pwreset_user (user_id, used_at, revoked_at, expires_at),
  KEY idx_onprem_pwreset_created (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
