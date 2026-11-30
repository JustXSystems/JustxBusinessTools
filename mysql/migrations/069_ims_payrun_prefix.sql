-- Configurable prefix for Accounts Payable payment runs (previously hardcoded as 'RUN').
ALTER TABLE ims_settings
  ADD COLUMN payrun_prefix VARCHAR(12) NOT NULL DEFAULT 'RUN' AFTER bill_prefix;
