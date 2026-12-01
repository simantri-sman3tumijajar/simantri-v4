-- ==============================================================================
-- Cloudflare D1 Migration: 0001_initial_schema.sql
-- Application: SiMantri (SMAN 3 Tumijajar)
-- ==============================================================================

-- 1. Metadata Version Tracking Table
CREATE TABLE IF NOT EXISTS app_state_meta (
  key TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  last_updated TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Unified Master State & Slice Storage (JSON Document Model in D1)
CREATE TABLE IF NOT EXISTS simantri_state (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 3. Core Table: Students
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
  data TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_students_kelas ON students (kelas);
CREATE INDEX IF NOT EXISTS idx_students_nisn ON students (nisn);
CREATE INDEX IF NOT EXISTS idx_students_nama ON students (nama);
CREATE INDEX IF NOT EXISTS idx_students_status ON students (status);

-- 4. Core Table: Teachers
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
  data TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_teachers_role ON teachers (role);
CREATE INDEX IF NOT EXISTS idx_teachers_status ON teachers (status);
CREATE INDEX IF NOT EXISTS idx_teachers_nip ON teachers (nip);
CREATE INDEX IF NOT EXISTS idx_teachers_mapel ON teachers (mata_pelajaran);

-- 5. Core Table: Assessments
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
  questions_data TEXT,
  rubric_data TEXT,
  submissions_data TEXT,
  data TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_assessments_mapel ON assessments (mata_pelajaran);
CREATE INDEX IF NOT EXISTS idx_assessments_kelas ON assessments (kelas);
CREATE INDEX IF NOT EXISTS idx_assessments_jenis ON assessments (jenis);
CREATE INDEX IF NOT EXISTS idx_assessments_teacher ON assessments (teacher_id);
CREATE INDEX IF NOT EXISTS idx_assessments_status ON assessments (status);

-- 6. Core Table: Attendance
CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  kelas TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  waktu_masuk TEXT,
  status TEXT NOT NULL DEFAULT 'Hadir' CHECK(status IN ('Hadir', 'Sakit', 'Izin', 'Alpa', 'Terlambat', 'Dispen')),
  tipe TEXT NOT NULL DEFAULT 'HARIAN' CHECK(tipe IN ('HARIAN', 'UJIAN', 'LITNUM', 'EKSTRAKURIKULER')),
  keterangan TEXT,
  recorded_by TEXT,
  assessment_id TEXT,
  ruang TEXT,
  data TEXT,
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

-- 7. Audit Log & Distributed Sync Delta Queue
CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  slice TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_id TEXT,
  data TEXT,
  device_id TEXT,
  tab_id TEXT,
  version INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sync_events_version ON sync_events (version);
CREATE INDEX IF NOT EXISTS idx_sync_events_slice ON sync_events (slice);

-- 8. Seed Default Metadata
INSERT OR IGNORE INTO app_state_meta (key, version, last_updated)
VALUES ('master', 1, datetime('now'));
