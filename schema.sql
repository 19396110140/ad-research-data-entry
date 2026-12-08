CREATE TABLE IF NOT EXISTS cases (
  uid TEXT PRIMARY KEY,
  cohort TEXT NOT NULL,
  study_id TEXT,
  data TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cases_cohort ON cases(cohort);
CREATE INDEX IF NOT EXISTS idx_cases_study_id ON cases(study_id);

CREATE TABLE IF NOT EXISTS case_images (
  id TEXT PRIMARY KEY,
  case_uid TEXT NOT NULL,
  category TEXT,
  img_date TEXT,
  note TEXT,
  data_url TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_case_images_uid ON case_images(case_uid);
