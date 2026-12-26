-- Per on-prem tenant quotation numbering. NULL = current legacy format.

ALTER TABLE onprem_tenants
  ADD COLUMN quote_numbering_json JSON NULL;
