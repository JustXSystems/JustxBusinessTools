-- On-Premise Enhancements: Per-Product Suite Authorization, WhatsApp Cloud API config, and Update Metadata.
-- Track: onprem-core (idempotent ALTER TABLE statements; duplicate columns are ignored by migration runner).

ALTER TABLE onprem_users
  ADD COLUMN allowed_products JSON NULL AFTER role;

ALTER TABLE onprem_instance
  ADD COLUMN whatsapp_config_enc TEXT NULL AFTER smtp_config_enc;

ALTER TABLE onprem_license_cache
  ADD COLUMN latest_app_version VARCHAR(48) NULL AFTER last_error_message;

ALTER TABLE onprem_license_cache
  ADD COLUMN release_notes_url VARCHAR(500) NULL AFTER latest_app_version;
