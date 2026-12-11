CREATE TABLE IF NOT EXISTS patient_portfolios (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reference_code TEXT NOT NULL CHECK (length(reference_code) = 13 AND substr(reference_code, 1, 5) = 'DEMO-'),
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  coverage_type TEXT NOT NULL CHECK (coverage_type IN (
    'Medicare','Medicare Advantage','Medicaid','Commercial','Dual eligible','Uninsured','Self-pay'
  )),
  plan TEXT NOT NULL DEFAULT '',
  clinical_needs TEXT NOT NULL DEFAULT '[]',
  resource_links TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS patient_portfolios_user_updated_idx
  ON patient_portfolios(user_id, updated_at);
