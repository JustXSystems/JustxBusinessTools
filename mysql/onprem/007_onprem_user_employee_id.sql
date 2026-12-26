-- On-prem users can sign in with Employee ID or work email.

ALTER TABLE onprem_users
  ADD COLUMN employee_id VARCHAR(64) NULL AFTER email;

ALTER TABLE onprem_users
  ADD UNIQUE KEY uq_onprem_users_employee_id (employee_id);
