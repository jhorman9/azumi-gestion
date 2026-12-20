-- Keep the original line numbers and links to expenses.
ALTER TABLE daily_closing_cash_outflows
  DROP CONSTRAINT chk_daily_closing_cash_outflows_line,
  MODIFY line_number INT UNSIGNED NOT NULL,
  ADD CONSTRAINT chk_outflow_line_positive CHECK (line_number > 0);

ALTER TABLE expenses MODIFY source_line INT UNSIGNED NULL;

ALTER TABLE daily_closing_channel_payments
  MODIFY payment_channel ENUM('pos','bac','banesco','yappy','ach','st_georges') NOT NULL;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('013_dynamic_cash_outflows', UTC_TIMESTAMP(3));
