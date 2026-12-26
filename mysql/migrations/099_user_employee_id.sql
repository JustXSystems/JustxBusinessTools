-- Organization users can sign in with Employee ID or work email.
-- Applied automatically by runPendingMigrations() on API startup.

ALTER TABLE users
  ADD COLUMN employee_id VARCHAR(64) NULL AFTER email;

ALTER TABLE users
  ADD UNIQUE KEY uq_users_employee_id (employee_id);
