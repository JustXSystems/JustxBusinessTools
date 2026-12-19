-- Quotation / document typography + authorized signature on Business Profile
ALTER TABLE business_profiles
  ADD COLUMN document_font_family VARCHAR(120) NULL,
  ADD COLUMN document_font_size TINYINT UNSIGNED NULL,
  ADD COLUMN document_font_weight SMALLINT UNSIGNED NULL,
  ADD COLUMN authorized_signature_url TEXT NULL;
