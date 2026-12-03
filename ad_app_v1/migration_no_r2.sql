PRAGMA foreign_keys=OFF;
ALTER TABLE images RENAME TO images_legacy;
CREATE TABLE images (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, object_key TEXT NOT NULL UNIQUE, file_name TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, data_base64 TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE CASCADE);
INSERT INTO images (id,case_id,object_key,file_name,content_type,size,data_base64,created_at,created_by) SELECT id,case_id,object_key,file_name,content_type,size,'',created_at,created_by FROM images_legacy;
DROP TABLE images_legacy;
CREATE INDEX IF NOT EXISTS idx_images_case_id ON images(case_id);
PRAGMA foreign_keys=ON;
