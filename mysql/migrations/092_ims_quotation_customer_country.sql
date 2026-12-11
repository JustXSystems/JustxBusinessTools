-- IMS Quotations: persist customer country alongside city/state for international quotes.

ALTER TABLE ims_quotations
  ADD COLUMN customer_country VARCHAR(80) NULL AFTER customer_state;
