-- ==============================================================================
-- SiMantri Cloudflare D1 Database Schema
-- SMAN 3 Tumijajar - Enterprise Cloud-Native Distributed Architecture
-- ==============================================================================

-- 1. Metadata & Version Tracking for Ultra-Fast Lightweight 5-Second Polling
CREATE TABLE IF NOT EXISTS app_state_meta (
  key TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  last_updated TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Master Unified State & Slices Storage (JSON Document Model in D1)
CREATE TABLE IF NOT EXISTS simantri_state (
  id TEXT PRIMARY KEY, -- 'master' or slice name ('teachers', 'students', 'classes', 'subjects', 'assessments', 'schoolInfo', etc.)
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 3. Dedicated Indexed Tables for High-Volume Query Optimization
CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  nama TEXT,
  nip TEXT,
  username TEXT,
  role TEXT,
  status TEXT DEFAULT 'offline',
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  nama TEXT,
  nisn TEXT,
  kelas TEXT,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  nama TEXT,
  fase TEXT,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  nama TEXT,
  kode TEXT,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  judul TEXT,
  mata_pelajaran TEXT,
  kelas TEXT,
  jenis TEXT,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. Audit Log & Distributed Sync Events
CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  slice TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_id TEXT,
  data TEXT,
  device_id TEXT,
  tab_id TEXT,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 5. High-Speed Delta Log with Field-Level LWW & Idempotency
CREATE TABLE IF NOT EXISTS sync_delta_log (
  tx_id TEXT PRIMARY KEY,
  slice TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  patch_data TEXT NOT NULL,
  field_timestamps TEXT,
  device_id TEXT,
  tab_id TEXT,
  version INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_simantri_state_updated_at ON simantri_state (updated_at);
CREATE INDEX IF NOT EXISTS idx_teachers_updated_at ON teachers (updated_at);
CREATE INDEX IF NOT EXISTS idx_students_updated_at ON students (updated_at);
CREATE INDEX IF NOT EXISTS idx_classes_updated_at ON classes (updated_at);
CREATE INDEX IF NOT EXISTS idx_subjects_updated_at ON subjects (updated_at);
CREATE INDEX IF NOT EXISTS idx_assessments_updated_at ON assessments (updated_at);
CREATE INDEX IF NOT EXISTS idx_sync_events_created_at ON sync_events (created_at);
CREATE INDEX IF NOT EXISTS idx_sync_delta_log_ms_ver ON sync_delta_log (updated_at_ms, version);
CREATE INDEX IF NOT EXISTS idx_sync_delta_log_slice_ms ON sync_delta_log (slice, updated_at_ms);

-- Seed initial version if not present
INSERT OR IGNORE INTO app_state_meta (key, version, last_updated)
VALUES ('master', 1, datetime('now'));

-- 6. Mobile Camera Scanner & WebRTC Cross-Isolate Signaling Tables
CREATE TABLE IF NOT EXISTS mobile_scanner_sessions (
  room_id TEXT PRIMARY KEY,
  guru_id TEXT,
  exam_id TEXT,
  status TEXT NOT NULL DEFAULT 'waiting',
  device_info TEXT,
  disconnect_message TEXT,
  pending_images TEXT DEFAULT '[]',
  total_images_received INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_ping_laptop INTEGER NOT NULL DEFAULT 0,
  last_ping_mobile INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mobile_scanner_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mobile_scanner_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  image_data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_scanner_expires ON mobile_scanner_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_mobile_signals_room_id ON mobile_scanner_signals (room_id, id);
CREATE INDEX IF NOT EXISTS idx_mobile_images_room_id ON mobile_scanner_images (room_id, id);

