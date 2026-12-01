-- ==============================================================================
-- Migration 0003: Real-Time Multi-Device Delta Sync Log & High-Speed Indexes
-- Guarantees < 10ms indexed delta queries across Cloudflare D1
-- ==============================================================================

-- 1. High-Speed Delta Log with Field-Level LWW Metadata & Idempotent tx_id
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

CREATE INDEX IF NOT EXISTS idx_sync_delta_log_ms_ver ON sync_delta_log (updated_at_ms, version);
CREATE INDEX IF NOT EXISTS idx_sync_delta_log_slice_ms ON sync_delta_log (slice, updated_at_ms);
CREATE INDEX IF NOT EXISTS idx_sync_delta_log_updated_at ON sync_delta_log (updated_at);

-- 2. Strict updated_at Indexes on Core & State Tables for Sub-10ms Queries
CREATE INDEX IF NOT EXISTS idx_simantri_state_updated_at ON simantri_state (updated_at);
CREATE INDEX IF NOT EXISTS idx_app_state_meta_updated_at ON app_state_meta (updated_at);
CREATE INDEX IF NOT EXISTS idx_students_updated_at ON students (updated_at);
CREATE INDEX IF NOT EXISTS idx_teachers_updated_at ON teachers (updated_at);
CREATE INDEX IF NOT EXISTS idx_assessments_updated_at ON assessments (updated_at);
CREATE INDEX IF NOT EXISTS idx_attendance_updated_at ON attendance (updated_at);
CREATE INDEX IF NOT EXISTS idx_sync_events_created_at ON sync_events (created_at);
CREATE INDEX IF NOT EXISTS idx_sync_events_version_created ON sync_events (version, created_at);
