-- On-Premise Automated Docker Updates: policy, live state, and upgrade history.
-- Track: onprem-core (runs only on customer-hosted On-Premise MySQL databases).

CREATE TABLE IF NOT EXISTS onprem_update_state (
  id TINYINT UNSIGNED NOT NULL,
  policy_json JSON NOT NULL,
  latest_release_json JSON NULL,
  phase VARCHAR(24) NOT NULL DEFAULT 'idle',
  update_detected_at TIMESTAMP NULL,
  countdown_ends_at TIMESTAMP NULL,
  countdown_reason VARCHAR(32) NULL,
  postponed_until TIMESTAMP NULL,
  last_checked_at TIMESTAMP NULL,
  last_auto_attempt_date VARCHAR(16) NULL,
  active_job_json JSON NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onprem_update_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  trigger_type VARCHAR(24) NOT NULL DEFAULT 'manual',
  actor_email VARCHAR(190) NULL,
  from_version VARCHAR(64) NULL,
  from_sha VARCHAR(64) NULL,
  to_version VARCHAR(64) NULL,
  to_sha VARCHAR(64) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'running',
  backup_file VARCHAR(255) NULL,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP NULL,
  duration_ms INT UNSIGNED NULL,
  summary VARCHAR(500) NULL,
  logs_json JSON NULL,
  PRIMARY KEY (id),
  KEY idx_onprem_update_history_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
