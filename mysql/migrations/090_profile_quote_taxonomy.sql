-- Shared Category + For (Engagement) taxonomy for Quotation V1, IMS Quotes, Enquiries, CRM Service.
-- Single source of truth on business_profiles; IMS Settings and Profile both edit this column.

ALTER TABLE business_profiles
  ADD COLUMN quote_taxonomy JSON NULL;
