CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, object_key TEXT NOT NULL UNIQUE, file_name TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, data_base64 TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_cases_updated_at ON cases(updated_at);
CREATE INDEX IF NOT EXISTS idx_images_case_id ON images(case_id);
CREATE TABLE IF NOT EXISTS import_rows (
  digest TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  sheet TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  case_id TEXT NOT NULL,
  data_json TEXT NOT NULL
);
