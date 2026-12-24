-- Business Profile: show or hide GSTIN on quotation preview / PDF.
-- Applied automatically by runPendingMigrations() on API startup (no manual SQL).
-- NULL / 1 = show (existing behaviour); 0 = hide.

ALTER TABLE business_profiles
  ADD COLUMN show_gstin_on_quotation TINYINT(1) NULL;
