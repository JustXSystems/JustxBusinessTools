-- SaaS-only: mirror Multi-GSTIN series_code onto business_profiles (#177).
-- On-Prem appliances do not have business_profiles; IMS settings.series_code is enough there.

ALTER TABLE business_profiles
  ADD COLUMN series_code VARCHAR(8) NULL AFTER gstin;
