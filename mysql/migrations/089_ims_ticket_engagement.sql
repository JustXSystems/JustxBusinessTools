-- CRM Service tickets: share Quotation Category + For (engagement) taxonomy.
ALTER TABLE ims_tickets
  ADD COLUMN engagement VARCHAR(24) NULL AFTER category;
