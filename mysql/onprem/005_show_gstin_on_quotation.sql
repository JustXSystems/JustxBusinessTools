-- Show or hide GSTIN on quotation preview / PDF (native On-Premise tenants).
-- NULL / 1 = show; 0 = hide.

ALTER TABLE onprem_tenants
  ADD COLUMN show_gstin_on_quotation TINYINT(1) NULL;
