-- Invoice paper density for DocumentPaper branding polish (#216).

ALTER TABLE ims_settings
  ADD COLUMN invoice_paper_density VARCHAR(16) NOT NULL DEFAULT 'comfort' AFTER default_gst_rate;
