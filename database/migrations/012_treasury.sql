-- Observed end-of-day balances are snapshots, never receipts.
CREATE TABLE treasury_entries (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 kind ENUM('balance','settlement') NOT NULL,
 account_name VARCHAR(100) NOT NULL,
 business_date DATE NOT NULL,
 reference_code VARCHAR(120) NOT NULL,
 amount DECIMAL(12,2) NOT NULL,
 fee DECIMAL(12,2) NOT NULL DEFAULT 0,
 created_by BIGINT UNSIGNED NOT NULL,
 created_at DATETIME(3) NOT NULL,
 voided_at DATETIME(3) NULL,
 active_key TINYINT AS (IF(voided_at IS NULL,1,NULL)) STORED,
 UNIQUE KEY uq_active_entry (kind,account_name,reference_code,active_key),
 KEY ix_treasury_period (kind,business_date),
 CONSTRAINT chk_treasury_values CHECK (amount>=0 AND fee>=0 AND fee<=amount),
 FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT INTO schema_migrations(version,applied_at) VALUES ('012_treasury',UTC_TIMESTAMP(3));
