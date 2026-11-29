CREATE TABLE payroll_employees (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(190) NOT NULL,
  position VARCHAR(120) NULL,
  hourly_rate DECIMAL(12,2) NOT NULL,
  hours_per_day DECIMAL(5,2) NOT NULL DEFAULT 8.00,
  overtime_percent DECIMAL(5,2) NOT NULL DEFAULT 25.00,
  educational_discount_percent DECIMAL(5,2) NOT NULL DEFAULT 1.25,
  social_security_percent DECIMAL(5,2) NOT NULL DEFAULT 9.75,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_payroll_employees_active_name (is_active, full_name),
  CONSTRAINT chk_payroll_employees_hourly_rate CHECK (hourly_rate >= 0),
  CONSTRAINT chk_payroll_employees_hours_per_day CHECK (hours_per_day > 0),
  CONSTRAINT chk_payroll_employees_overtime_percent CHECK (overtime_percent >= 0),
  CONSTRAINT fk_payroll_employees_created_by
    FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payroll_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status ENUM('draft', 'paid', 'void') NOT NULL DEFAULT 'draft',
  payment_method ENUM('cash', 'card', 'transfer', 'yappy', 'other') NOT NULL,
  payment_reference VARCHAR(120) NULL,
  regular_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  overtime_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  gross_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  educational_discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  social_security_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  other_deductions_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  net_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  paid_at DATETIME(3) NULL,
  voided_at DATETIME(3) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_payroll_runs_period_status (period_start, period_end, status),
  CONSTRAINT chk_payroll_runs_period CHECK (period_end >= period_start),
  CONSTRAINT chk_payroll_run_status_dates CHECK (
    (status = 'paid' AND paid_at IS NOT NULL)
    OR (status != 'paid' AND paid_at IS NULL)
  ),
  CONSTRAINT fk_payroll_runs_created_by
    FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payroll_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  payroll_run_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  employee_name VARCHAR(190) NOT NULL,
  hourly_rate DECIMAL(12,2) NOT NULL,
  days_worked DECIMAL(5,2) NOT NULL,
  hours_per_day DECIMAL(5,2) NOT NULL,
  regular_hours DECIMAL(7,2) NOT NULL,
  overtime_percent DECIMAL(5,2) NOT NULL,
  overtime_hourly_rate DECIMAL(12,2) NOT NULL,
  overtime_hours DECIMAL(7,2) NOT NULL,
  regular_amount DECIMAL(12,2) NOT NULL,
  overtime_amount DECIMAL(12,2) NOT NULL,
  gross_amount DECIMAL(12,2) NOT NULL,
  educational_discount_percent DECIMAL(5,2) NOT NULL,
  educational_discount_amount DECIMAL(12,2) NOT NULL,
  social_security_percent DECIMAL(5,2) NOT NULL,
  social_security_amount DECIMAL(12,2) NOT NULL,
  other_deductions DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  net_amount DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payroll_items_run_employee (payroll_run_id, employee_id),
  KEY ix_payroll_items_employee (employee_id),
  CONSTRAINT fk_payroll_items_run
    FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs (id) ON DELETE CASCADE,
  CONSTRAINT fk_payroll_items_employee
    FOREIGN KEY (employee_id) REFERENCES payroll_employees (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('009_payroll', UTC_TIMESTAMP(3));
