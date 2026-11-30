-- Per-module operational configurations for Inventory, Purchasing, Sales, BOM,
-- Daily Closing, Field Ops (Onsite Track), and Help Desk.
ALTER TABLE ims_settings
  ADD COLUMN module_configs_json JSON NULL AFTER enquiry_settings_json;
