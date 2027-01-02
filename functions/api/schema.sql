-- ==============================================================================
-- SiMantri Cloudflare D1 Database Schema
-- Location: functions/api/schema.sql
-- Framework: Cloudflare Pages / Workers D1 (SQLite Engine)
-- ==============================================================================

-- 1. Metadata & Version Tracking for Lightweight Real-Time Polling (< 100 bytes)
CREATE TABLE IF NOT EXISTS app_state_meta (
  key TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  last_updated TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Master Unified State Document Store (High-speed JSON slice model)
CREATE TABLE IF NOT EXISTS simantri_state (
  id TEXT PRIMARY KEY, -- 'master' or slice name ('teachers', 'students', 'classes', 'subjects', 'assessments', 'attendance')
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 3. Core Table: Students (Data Siswa & Profil Akademik)
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  nis TEXT,
  nisn TEXT UNIQUE,
  nama TEXT NOT NULL,
  kelas TEXT NOT NULL,
  fase TEXT DEFAULT 'F',
  jenis_kelamin TEXT CHECK(jenis_kelamin IN ('L', 'P', 'Laki-laki', 'Perempuan')),
  agama TEXT,
  tempat_lahir TEXT,
  tanggal_lahir TEXT,
  nomor_telepon TEXT,
  nama_ortu TEXT,
  status TEXT NOT NULL DEFAULT 'aktif' CHECK(status IN ('aktif', 'mutasi', 'lulus', 'nonaktif')),
  foto_url TEXT,
  data TEXT, -- Optional JSON for extended attributes & BK profiles
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_students_kelas ON students (kelas);
CREATE INDEX IF NOT EXISTS idx_students_nisn ON students (nisn);
CREATE INDEX IF NOT EXISTS idx_students_nama ON students (nama);
CREATE INDEX IF NOT EXISTS idx_students_status ON students (status);

-- 4. Core Table: Teachers (Data Guru, Akun & Presence Real-Time)
CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  nip TEXT UNIQUE,
  nama TEXT NOT NULL,
  gelar TEXT,
  username TEXT UNIQUE,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'guru' CHECK(role IN ('admin', 'guru', 'kepsek', 'operator', 'bk', 'wali_kelas')),
  mata_pelajaran TEXT,
  is_wali_kelas INTEGER DEFAULT 0,
  wali_kelas TEXT,
  status TEXT NOT NULL DEFAULT 'offline' CHECK(status IN ('online', 'offline', 'away')),
  active_module TEXT DEFAULT 'sumatif',
  current_activity TEXT,
  active_assessment_id TEXT,
  active_assessment_info TEXT,
  last_login TEXT,
  last_active TEXT,
  foto_url TEXT,
  data TEXT, -- Optional JSON for extended credentials / privileges
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_teachers_role ON teachers (role);
CREATE INDEX IF NOT EXISTS idx_teachers_status ON teachers (status);
CREATE INDEX IF NOT EXISTS idx_teachers_nip ON teachers (nip);
CREATE INDEX IF NOT EXISTS idx_teachers_mapel ON teachers (mata_pelajaran);

-- 5. Core Table: Assessments (Bank Soal, Asesmen & Ujian)
CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  judul TEXT NOT NULL,
  mata_pelajaran TEXT NOT NULL,
  kelas TEXT NOT NULL,
  fase TEXT DEFAULT 'F',
  jenis TEXT NOT NULL CHECK(jenis IN ('FORMATIF', 'SUMATIF', 'ASTS', 'ASAS', 'ASAJ', 'CBT', 'DIAGNOSTIK')),
  tahun_ajaran TEXT NOT NULL DEFAULT '2026/2027',
  semester TEXT NOT NULL DEFAULT 'Genap',
  teacher_id TEXT,
  teacher_nama TEXT,
  tanggal_pelaksanaan TEXT,
  durasi_menit INTEGER DEFAULT 90,
  bobot_pg REAL DEFAULT 50.0,
  bobot_uraian REAL DEFAULT 50.0,
  total_soal INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'ongoing', 'completed', 'archived')),
  token TEXT,
  questions_data TEXT, -- JSON Array of Question Objects
  rubric_data TEXT,    -- JSON Grading Rubric & AI Grading Guidelines
  submissions_data TEXT, -- JSON Array of Student Submissions & Scored Results
  data TEXT, -- Full Assessment JSON Document for high-speed hydration
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_assessments_mapel ON assessments (mata_pelajaran);
CREATE INDEX IF NOT EXISTS idx_assessments_kelas ON assessments (kelas);
CREATE INDEX IF NOT EXISTS idx_assessments_jenis ON assessments (jenis);
CREATE INDEX IF NOT EXISTS idx_assessments_teacher ON assessments (teacher_id);
CREATE INDEX IF NOT EXISTS idx_assessments_status ON assessments (status);

-- 6. Core Table: Attendance (Presensi Harian, Ujian & Litnum)
CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  kelas TEXT NOT NULL,
  tanggal TEXT NOT NULL, -- Format YYYY-MM-DD
  waktu_masuk TEXT,      -- Format HH:mm:ss
  status TEXT NOT NULL DEFAULT 'Hadir' CHECK(status IN ('Hadir', 'Sakit', 'Izin', 'Alpa', 'Terlambat', 'Dispen')),
  tipe TEXT NOT NULL DEFAULT 'HARIAN' CHECK(tipe IN ('HARIAN', 'UJIAN', 'LITNUM', 'EKSTRAKURIKULER')),
  keterangan TEXT,
  recorded_by TEXT, -- ID Guru / Pengawas / Admin
  assessment_id TEXT, -- Relasi opsional jika presensi berlangsung saat ujian / asesmen
  ruang TEXT,
  data TEXT, -- JSON metadata tambahan (koordinat GPS, bukti foto/surat, barcode ID)
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (assessment_id) REFERENCES assessments(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_student_date ON attendance (student_id, tanggal);
CREATE INDEX IF NOT EXISTS idx_attendance_kelas_date ON attendance (kelas, tanggal);
CREATE INDEX IF NOT EXISTS idx_attendance_tanggal ON attendance (tanggal);
CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance (status);
CREATE INDEX IF NOT EXISTS idx_attendance_tipe ON attendance (tipe);
CREATE INDEX IF NOT EXISTS idx_attendance_assessment ON attendance (assessment_id);

-- 7. Audit Log & Distributed Real-Time Sync Delta Queue
CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  slice TEXT NOT NULL,
  action TEXT NOT NULL, -- 'INSERT', 'UPDATE', 'DELETE', 'PATCH'
  entity_id TEXT,
  data TEXT,
  device_id TEXT,
  tab_id TEXT,
  version INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sync_events_version ON sync_events (version);
CREATE INDEX IF NOT EXISTS idx_sync_events_slice ON sync_events (slice);
CREATE INDEX IF NOT EXISTS idx_sync_events_created_at ON sync_events (created_at);

-- 7b. High-Speed Delta Log for Field-Level LWW & Sub-10ms Delta Polling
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
CREATE INDEX IF NOT EXISTS idx_app_state_meta_updated_at ON app_state_meta (updated_at);
CREATE INDEX IF NOT EXISTS idx_simantri_state_updated_at ON simantri_state (updated_at);
CREATE INDEX IF NOT EXISTS idx_students_updated_at ON students (updated_at);
CREATE INDEX IF NOT EXISTS idx_teachers_updated_at ON teachers (updated_at);
CREATE INDEX IF NOT EXISTS idx_assessments_updated_at ON assessments (updated_at);
CREATE INDEX IF NOT EXISTS idx_attendance_updated_at ON attendance (updated_at);

-- 8. Mobile Camera Scanner Relay Sessions & Cross-Isolate Signaling (12-hour TTL)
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

-- 9. Initial Bootstrap Seed (Default system version)
INSERT OR IGNORE INTO app_state_meta (key, version, last_updated)
VALUES ('master', 1, datetime('now'));

-- 10. Self-Contained Schedule Management & Notification Tables (NO Google / NO FCM)
CREATE TABLE IF NOT EXISTS schedule_configs (
  config_id TEXT PRIMARY KEY,
  academic_year TEXT NOT NULL,
  semester TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  schedule_version INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_time_slots (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  day_of_week INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_slots_cfg ON schedule_time_slots (config_id, day_of_week, sort_order);

CREATE TABLE IF NOT EXISTS schedule_teacher_codes (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_codes_cfg ON schedule_teacher_codes (config_id);

CREATE TABLE IF NOT EXISTS schedule_entries (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  day_of_week INTEGER NOT NULL,
  time_slot_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_entries_cfg ON schedule_entries (config_id);

CREATE TABLE IF NOT EXISTS schedule_duties (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  day_of_week INTEGER NOT NULL,
  duty_type TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_duties_cfg ON schedule_duties (config_id);

CREATE TABLE IF NOT EXISTS schedule_teaching_blocks (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_blocks_cfg ON schedule_teaching_blocks (config_id, teacher_id);

CREATE TABLE IF NOT EXISTS schedule_notifications (
  id TEXT PRIMARY KEY,
  config_id TEXT NOT NULL,
  schedule_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sched_notif_cfg ON schedule_notifications (config_id, created_at DESC);

CREATE TABLE IF NOT EXISTS schedule_notification_prefs (
  teacher_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_sync_meta (
  key TEXT PRIMARY KEY,
  seq INTEGER NOT NULL DEFAULT 1,
  event_name TEXT NOT NULL,
  payload TEXT,
  updated_at TEXT NOT NULL
);

