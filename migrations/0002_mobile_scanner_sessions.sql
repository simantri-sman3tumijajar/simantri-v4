-- Migration 0002: Mobile Camera Scanner Relay Sessions (12-hour reload-proof TTL)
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

CREATE INDEX IF NOT EXISTS idx_mobile_scanner_expires ON mobile_scanner_sessions (expires_at);
