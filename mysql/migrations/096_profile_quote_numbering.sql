-- Per Business Profile quotation numbering. NULL = current legacy format.
-- Applied automatically by runPendingMigrations() on API startup (no manual SQL).

ALTER TABLE business_profiles
  ADD COLUMN quote_numbering JSON NULL;
