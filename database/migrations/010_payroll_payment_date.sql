ALTER TABLE payroll_runs
  ADD COLUMN payment_date DATE NULL AFTER payment_reference,
  ADD KEY ix_payroll_runs_payment_date (payment_date, id);

INSERT INTO schema_migrations (version, applied_at)
VALUES ('010_payroll_payment_date', UTC_TIMESTAMP(3));
