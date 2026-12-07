-- ============================================================================
-- AD 临床-病理分期研究 EDC 系统 · Cloudflare D1 数据库建表脚本
-- 在 Cloudflare 控制台 -> D1 SQL Database -> ad-db -> Console 中粘贴执行
-- ============================================================================

-- 1. 病例主表（本院队列 & ADNI 队列统一存储，JSON 灵活兼容所有字段）
CREATE TABLE IF NOT EXISTS cases (
  uid TEXT PRIMARY KEY,
  cohort TEXT NOT NULL,          -- 'hospital' 或 'adni'
  study_id TEXT,                 -- 研究编号或 ADNI 编号
  data TEXT NOT NULL,            -- 病例完整 JSON（不含图片 base64，保证加载极速）
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_cases_cohort ON cases(cohort);
CREATE INDEX IF NOT EXISTS idx_cases_study_id ON cases(study_id);

-- 2. 病例影像附件表（前端压缩后存入 D1，免绑卡、免 R2）
CREATE TABLE IF NOT EXISTS case_images (
  id TEXT PRIMARY KEY,
  case_uid TEXT NOT NULL,        -- 关联 cases.uid
  category TEXT,                 -- 影像类别（MRI / Aβ-PET / tau-PET / 量表等）
  img_date TEXT,                 -- 检查/拍摄日期
  note TEXT,                     -- 影像备注
  data_url TEXT NOT NULL,        -- 压缩后的 JPEG Base64
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_case_images_uid ON case_images(case_uid);
