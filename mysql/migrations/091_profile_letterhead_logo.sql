-- Business Profile: optional large/wordmark logo for document letterheads,
-- plus per-profile mode (mark vs prefer large) for Live Preview / PDF.

ALTER TABLE business_profiles
  ADD COLUMN logo_large_data_url LONGTEXT NULL,
  ADD COLUMN letterhead_logo_mode VARCHAR(16) NULL;
