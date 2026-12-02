-- Migration 0004: Persistent Cross-Isolate WebRTC Signaling & Atomic Image Queue in D1
CREATE TABLE IF NOT EXISTS mobile_scanner_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  sender TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_signals_room_id ON mobile_scanner_signals (room_id, id);

CREATE TABLE IF NOT EXISTS mobile_scanner_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  image_data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_images_room_id ON mobile_scanner_images (room_id, id);
