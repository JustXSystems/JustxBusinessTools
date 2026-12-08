-- A/R Reserve Invoice (#214): bill before delivery — AR/revenue on issue, stock OUT later.

ALTER TABLE ims_invoices
  ADD COLUMN reserve_invoice TINYINT(1) NOT NULL DEFAULT 0 AFTER stock_posted;
