-- Multi-GSTIN / per-branch document series (#177).
-- Branches (IMS tenant_id) already isolate sequences; series_code makes printed
-- company codes unique when names share a prefix.
-- seller_gstin / series_code on commercial docs freeze seller identity at issue.
-- SaaS business_profiles.series_code lives in 075_saas_business_profile_series.sql
-- so On-Prem IMS hosts (no business_profiles) still apply this track cleanly.

ALTER TABLE ims_settings
  ADD COLUMN series_code VARCHAR(8) NULL AFTER business_name;

ALTER TABLE ims_invoices
  ADD COLUMN seller_gstin VARCHAR(20) NULL AFTER customer_gstin,
  ADD COLUMN series_code VARCHAR(8) NULL AFTER seller_gstin;

ALTER TABLE ims_quotations
  ADD COLUMN seller_gstin VARCHAR(20) NULL AFTER customer_gstin,
  ADD COLUMN series_code VARCHAR(8) NULL AFTER seller_gstin;

-- series_code stays NULL until set in Settings; formatDocNo falls back to business_name.
