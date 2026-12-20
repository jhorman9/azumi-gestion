-- Apply after 010. NULL opening_cash identifies a pre-reconciliation closing.
ALTER TABLE daily_closings
  ADD opening_cash DECIMAL(12,2) NULL,
  ADD pos_total DECIMAL(12,2) NULL,
  ADD counted_cash DECIMAL(12,2) NULL,
  ADD sales_difference DECIMAL(14,2) NULL,
  ADD cash_difference DECIMAL(14,2) NULL,
  ADD difference_reason VARCHAR(500) NULL,
  ADD revision INT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE daily_closing_cash_outflows
  ADD kind ENUM('expense','withdrawal','deposit','advance','recorded','other') NOT NULL DEFAULT 'other',
  ADD supplier_id BIGINT UNSIGNED NULL,
  ADD FOREIGN KEY (supplier_id) REFERENCES suppliers(id);

ALTER TABLE expenses
  ADD source_closing_id BIGINT UNSIGNED NULL,
  ADD source_line TINYINT UNSIGNED NULL,
  ADD UNIQUE KEY uq_expense_closing_line (source_closing_id,source_line),
  ADD FOREIGN KEY (source_closing_id) REFERENCES daily_closings(id),
  ADD operation_key CHAR(36) NULL UNIQUE;

ALTER TABLE bill_payments ADD operation_key CHAR(36) NULL UNIQUE;

INSERT INTO schema_migrations(version,applied_at) VALUES ('011_cash_reconciliation',UTC_TIMESTAMP(3));
