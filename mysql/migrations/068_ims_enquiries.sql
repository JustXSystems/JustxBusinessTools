-- Native IMS Enquiry Management System (Omnichannel Lead Capture, Smart Acknowledgement,
-- Follow-up Discussions, Site Visits, AI Lead Scoring, SLA Tracking & Quotation Closure).
-- Partitioned by tenant_id = business profile. Zero stock/GL impact.

CREATE TABLE IF NOT EXISTS ims_enquiries (
  id VARCHAR(64) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  enquiry_no VARCHAR(64) NOT NULL,
  stage VARCHAR(32) NOT NULL DEFAULT 'new',
  priority VARCHAR(16) NOT NULL DEFAULT 'medium',
  temperature VARCHAR(16) NOT NULL DEFAULT 'warm',
  lead_score TINYINT UNSIGNED NOT NULL DEFAULT 0,

  -- Omnichannel source & campaign attribution
  source VARCHAR(32) NOT NULL DEFAULT 'phone',
  sub_source VARCHAR(80) NULL,
  campaign_name VARCHAR(120) NULL,
  utm_source VARCHAR(80) NULL,
  utm_medium VARCHAR(80) NULL,
  utm_campaign VARCHAR(120) NULL,
  parent_system VARCHAR(80) NULL,
  external_ref_id VARCHAR(120) NULL,

  -- Smart acknowledgement tracking
  parent_acknowledged TINYINT(1) NOT NULL DEFAULT 0,
  ack_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  ack_channel VARCHAR(24) NULL,
  ack_at TIMESTAMP NULL,
  ack_by VARCHAR(120) NULL,
  ack_note VARCHAR(500) NULL,
  ack_sla_due_at TIMESTAMP NULL,

  -- Prospect / Customer & Party linkage
  party_id VARCHAR(64) NULL,
  customer_name VARCHAR(200) NOT NULL,
  customer_company VARCHAR(200) NULL,
  customer_phone VARCHAR(40) NULL,
  customer_phone_norm VARCHAR(20) NULL,
  customer_email VARCHAR(180) NULL,
  customer_city VARCHAR(80) NULL,
  customer_state VARCHAR(80) NULL,
  customer_address VARCHAR(500) NULL,
  customer_gstin VARCHAR(20) NULL,

  -- Requirement, category & BANT qualification
  subject VARCHAR(240) NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'other',
  engagement VARCHAR(24) NOT NULL DEFAULT 'sale',
  requirements TEXT NULL,
  analysis_notes TEXT NULL,
  estimated_value DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
  expected_close_date DATE NULL,
  site_visit_required TINYINT(1) NOT NULL DEFAULT 0,
  bant_json JSON NULL,
  tags_json JSON NULL,

  -- Ownership, follow-up & velocity counters
  owner_user_id INT UNSIGNED NULL,
  owner_name VARCHAR(120) NULL,
  next_follow_up_at DATETIME NULL,
  next_action VARCHAR(240) NULL,
  last_contacted_at TIMESTAMP NULL,
  activity_count INT UNSIGNED NOT NULL DEFAULT 0,
  site_visit_count INT UNSIGNED NOT NULL DEFAULT 0,

  -- Closure & primary quotation reference
  primary_quotation_id VARCHAR(64) NULL,
  primary_quote_no VARCHAR(64) NULL,
  closed_at TIMESTAMP NULL,
  closed_by VARCHAR(120) NULL,
  lost_reason VARCHAR(160) NULL,
  lost_notes VARCHAR(500) NULL,

  created_by_user_id INT UNSIGNED NULL,
  created_by_name VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uq_ims_enquiries_no (tenant_id, enquiry_no),
  KEY idx_ims_enquiries_tenant_stage (tenant_id, stage, updated_at),
  KEY idx_ims_enquiries_ack (tenant_id, ack_status, ack_sla_due_at),
  KEY idx_ims_enquiries_followup (tenant_id, next_follow_up_at),
  KEY idx_ims_enquiries_owner (tenant_id, owner_user_id, stage),
  KEY idx_ims_enquiries_source (tenant_id, source, created_at),
  KEY idx_ims_enquiries_phone (tenant_id, customer_phone_norm),
  KEY idx_ims_enquiries_email (tenant_id, customer_email),
  KEY idx_ims_enquiries_extref (tenant_id, external_ref_id),
  KEY idx_ims_enquiries_quote (tenant_id, primary_quotation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ims_enquiry_activities (
  id VARCHAR(64) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  enquiry_id VARCHAR(64) NOT NULL,
  kind VARCHAR(24) NOT NULL DEFAULT 'note',
  direction VARCHAR(16) NOT NULL DEFAULT 'outbound',
  outcome VARCHAR(32) NULL,
  summary VARCHAR(300) NOT NULL,
  details TEXT NULL,
  duration_min SMALLINT UNSIGNED NULL,
  next_follow_up_at DATETIME NULL,
  next_action VARCHAR(240) NULL,
  meta_json JSON NULL,
  actor_user_id INT UNSIGNED NULL,
  actor_name VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ims_enq_act_enquiry (tenant_id, enquiry_id, created_at),
  KEY idx_ims_enq_act_kind (tenant_id, kind, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ims_enquiry_site_visits (
  id VARCHAR(64) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  enquiry_id VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'scheduled',
  scheduled_at DATETIME NULL,
  visited_at DATETIME NULL,
  assigned_user_id INT UNSIGNED NULL,
  assigned_user_name VARCHAR(120) NULL,
  site_address VARCHAR(500) NULL,
  city VARCHAR(80) NULL,
  lat DECIMAL(10, 7) NULL,
  lng DECIMAL(10, 7) NULL,
  contact_person VARCHAR(160) NULL,
  contact_phone VARCHAR(40) NULL,
  feasibility VARCHAR(24) NOT NULL DEFAULT 'pending',
  findings TEXT NULL,
  measurements_json JSON NULL,
  recommended_scope TEXT NULL,
  photo_note VARCHAR(500) NULL,
  field_task_id VARCHAR(64) NULL,
  created_by_user_id INT UNSIGNED NULL,
  created_by_name VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ims_enq_visit_enquiry (tenant_id, enquiry_id, scheduled_at),
  KEY idx_ims_enq_visit_status (tenant_id, status, scheduled_at),
  KEY idx_ims_enq_visit_assignee (tenant_id, assigned_user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ims_enquiry_quotations (
  id VARCHAR(64) NOT NULL,
  tenant_id INT UNSIGNED NOT NULL,
  enquiry_id VARCHAR(64) NOT NULL,
  quotation_id VARCHAR(64) NOT NULL,
  quote_no VARCHAR(64) NOT NULL,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  linked_by VARCHAR(120) NULL,
  linked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ims_enq_quote (tenant_id, enquiry_id, quotation_id),
  KEY idx_ims_enq_quote_q (tenant_id, quotation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE ims_quotations
  ADD COLUMN enquiry_id VARCHAR(64) NULL AFTER party_id,
  ADD COLUMN enquiry_no VARCHAR(64) NULL AFTER enquiry_id,
  ADD KEY idx_ims_quotations_enquiry (tenant_id, enquiry_id);

ALTER TABLE ims_settings
  ADD COLUMN enquiry_settings_json JSON NULL AFTER quote_settings_json;
