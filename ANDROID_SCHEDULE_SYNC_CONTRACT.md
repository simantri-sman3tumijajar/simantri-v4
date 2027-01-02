# Kontrak Sinkronisasi Jadwal Pelajaran — SiMantri Web ↔ Android (100% Mandiri)

Dokumen ini mendefinisikan kontrak API & struktur data **100% mandiri (self-contained)** antara server pusat **SiMantri (SMAN 3 Tumijajar)** dan aplikasi Android **SiMantri** — **tanpa Google Sign-In, tanpa Google OAuth, tanpa Google Calendar/Sheets/Drive, dan tanpa Firebase Cloud Messaging (FCM)**.

---

## 1. Base URL & Prinsip Umum
- **Base URL produksi:** `https://simantri.sman3tumijajar.sch.id`
- **Format:** `application/json; charset=utf-8`
- **Zona Waktu Resmi:** `Asia/Jakarta` (WIB, UTC+7)
- **Pengenal Hari (`dayOfWeek`):** `1` = Senin, `2` = Selasa, `3` = Rabu, `4` = Kamis, `5` = Jumat
- **Satuan Waktu Numerik:** `startMinutes` dan `endMinutes` adalah jumlah menit sejak `00:00` WIB (misal `07:45` = `465`, `09:30` = `570`).

---

## 2. Daftar Endpoint Server Pusat SiMantri

| Method | Endpoint | Fungsi |
| :--- | :--- | :--- |
| `GET` | `/api/schedule/version?configId=...` | Cek cepat versi jadwal aktif (`scheduleVersion` & `updatedAt`) untuk memutuskan apakah Android perlu mengunduh ulang. |
| `GET` | `/api/schedule/teacher/:teacherId?configId=...` | **Endpoint utama Android.** Mengembalikan blok mengajar tergabung (*Smart Block Merging*), jadwal Piket/SAPA, preferensi notifikasi guru, dan kotak masuk notifikasi. |
| `GET` | `/api/schedule/full?configId=...` | Snapshot lengkap (khusus Web/Admin atau mode *offline cache* sekolah). |
| `GET` | `/api/schedule/stream` | Stream real-time **Server-Sent Events (SSE)** untuk pembaruan instan tanpa FCM. |
| `POST` | `/api/schedule/notifications/:notifId/read` | Menandai satu notifikasi sudah dibaca (`{ "userId": "tch-xxx" }`). |
| `POST` | `/api/schedule/notifications/read-all` | Menandai seluruh notifikasi guru sudah dibaca (`{ "userId": "tch-xxx" }`). |
| `POST` | `/api/schedule/notification-prefs/:teacherId` | Menyimpan preferensi pengingat guru dari Web maupun Android agar kedua perangkat selalu sinkron. |

---

## 3. Struktur JSON Utama (`GET /api/schedule/teacher/:teacherId`)

```json
{
  "success": true,
  "config": {
    "id": "2026-2027_Ganjil",
    "configId": "2026-2027_Ganjil",
    "academicYear": "2026/2027",
    "semester": "Ganjil",
    "isActive": true,
    "timezone": "Asia/Jakarta",
    "scheduleVersion": 3,
    "targetJpPerClass": 47,
    "effectiveDate": "2026-07-13",
    "schoolName": "SMA Negeri 3 Tumijajar",
    "principalName": "Nama Kepala Sekolah",
    "principalNip": "19xxxxxxxx",
    "pembudiPrograms": {
      "1": "Upacara Bendera",
      "2": "Literasi Membaca (SERASI)",
      "3": "Numerasi",
      "4": "Mengaji Pagi (SAJI) & Berbahasa Lampung",
      "5": "Jum'at Berbahasa Inggris & Jumat Sehat Ceria",
      "daily": "SAPA, Sholat Dzuhur Bersama, Korve/Asri, Makan Bekal Bersama"
    },
    "lastPublishedAt": "2026-07-12T10:15:00.000Z"
  },
  "scheduleVersion": 3,
  "timezone": "Asia/Jakarta",
  "teachingBlock": {
    "teacherId": "tch-123",
    "teacherName": "Budi Santoso, S.Pd.",
    "configId": "2026-2027_Ganjil",
    "scheduleVersion": 3,
    "totalWeeklyJp": 24,
    "blocks": [
      {
        "blockId": "2026-2027_Ganjil_tch-123_d1_465_kls-x1",
        "dayOfWeek": 1,
        "dayName": "Senin",
        "periodStart": 1,
        "periodEnd": 3,
        "periodLabel": "Jam ke 1–3",
        "startTime": "07:45",
        "endTime": "09:30",
        "startMinutes": 465,
        "endMinutes": 570,
        "classId": "kls-x1",
        "className": "X.1",
        "subjectId": "mapel-mtk",
        "subjectName": "Matematika",
        "code": "4a"
      }
    ],
    "piketDays": [{ "dayOfWeek": 2, "dayName": "Selasa" }],
    "sapaDays": [{ "dayOfWeek": 5, "dayName": "Jumat" }],
    "updatedAt": "2026-07-12T10:15:00.000Z"
  },
  "notificationPrefs": {
    "teacherId": "tch-123",
    "morningRecapEnabled": true,
    "morningRecapTime": "06:30",
    "leadMinutes": 10,
    "piketReminderEnabled": true,
    "sapaReminderEnabled": true,
    "updatedAt": "2026-07-12T10:15:00.000Z"
  },
  "notifications": [
    {
      "id": "notif_uuid",
      "notifId": "notif_uuid",
      "configId": "2026-2027_Ganjil",
      "type": "SCHEDULE_PUBLISHED",
      "scheduleVersion": 3,
      "title": "Pembaruan Jadwal Pelajaran",
      "message": "Jadwal KBM terbaru telah diterbitkan. Silakan periksa jadwal mengajar Anda.",
      "targetTeacherIds": ["tch-123"],
      "readByUserIds": [],
      "createdBy": "admin",
      "createdByName": "Admin Kurikulum",
      "createdAt": "2026-07-12T10:15:00.000Z"
    }
  ],
  "updatedAt": "2026-07-12T10:15:00.000Z"
}
```

---

## 4. Event Real-Time SSE (`GET /api/schedule/stream`)
Android dapat membuka koneksi SSE saat aplikasi berada di foreground:

- `connected`: koneksi aktif `{ ok: true, ts }`
- `schedule_updated`: ada perubahan draft oleh admin `{ configId, reason, version }`
- `schedule_published`: jadwal baru resmi diterbitkan `{ configId, scheduleVersion, notification, totalCompiledTeachers }`
- `notification_prefs_updated`: preferensi pengingat guru diperbarui `{ teacherId, prefs }`

---

## 5. Implementasi Pengingat Lokal Android (Tanpa Google / Tanpa FCM)

### A. Strategi Sinkronisasi Hemat Baterai (`WorkManager`)
1. Simpan `cachedScheduleVersion` secara lokal (Room / SharedPreferences / DataStore).
2. Jalankan `PeriodicWorkRequest` setiap **15–30 menit** (dan saat aplikasi dibuka / tombol *Refresh* ditekan) ke:
   `GET /api/schedule/version`
3. Jika `response.scheduleVersion > cachedScheduleVersion`:
   - Panggil `GET /api/schedule/teacher/{teacherId}`
   - Simpan snapshot baru ke database lokal agar jadwal tetap dapat dibuka **100% offline**.
   - Tampilkan notifikasi lokal jika ada item baru di `notifications[]` yang `id`-nya belum tercatat di penyimpanan lokal.
   - Jadwalkan ulang semua alarm lokal melalui `AlarmManager`.

### B. Penjadwalan Alarm Lokal (`AlarmManager`)
Gunakan **Smart Merged Blocks (`teachingBlock.blocks`)** agar guru hanya menerima **1 pengingat per sesi blok** (misal Jam ke 1–3 menjadi satu alarm pada `07:35 WIB`, bukan 3 alarm terpisah).

1. **Pengingat Sebelum Masuk Kelas:**
   - Untuk setiap `block` di `teachingBlock.blocks`:
   - Hitung `alarmMinutes = block.startMinutes - notificationPrefs.leadMinutes` (`5 | 10 | 15` menit).
   - Konversi ke zona waktu `Asia/Jakarta` (`ZoneId.of("Asia/Jakarta")`) untuk hari `block.dayOfWeek`.
   - Gunakan `setExactAndAllowWhileIdle` (dengan `requestCode` deterministik dari hash `block.blockId`) agar presisi tepat waktu.
   - Teks notifikasi:
     - **Judul:** `Pengingat Mengajar (${leadMinutes} menit lagi)`
     - **Isi:** `${block.periodLabel} (${block.startTime}–${block.endTime} WIB) • Kelas ${block.className} — ${block.subjectName}`
   - Aksi klik notifikasi: buka langsung menu **Absensi Mata Pelajaran** dengan pre-fill `classId`, `subjectId`, dan `periodStart`.

2. **Rekap Pagi Harian:**
   - Jika `notificationPrefs.morningRecapEnabled == true` dan hari Senin–Jumat memiliki minimal 1 blok mengajar:
   - Jadwalkan alarm harian pada `notificationPrefs.morningRecapTime` (default `06:30 WIB`).

3. **Pengingat Tugas Piket & SAPA:**
   - Jika `notificationPrefs.piketReminderEnabled == true` dan hari ini ada di `teachingBlock.piketDays[]`, jadwalkan pengingat `06:45 WIB`.
   - Jika `notificationPrefs.sapaReminderEnabled == true` dan hari ini ada di `teachingBlock.sapaDays[]`, jadwalkan pengingat `06:50 WIB`.

4. **Reschedule Setelah Reboot:**
   - Daftarkan `BroadcastReceiver` untuk `android.intent.action.BOOT_COMPLETED` untuk membaca cache jadwal lokal dan menjadwalkan ulang seluruh alarm `AlarmManager`.

---

## 6. Struktur Data Referensi (Kesesuaian dengan Web Pusat)
- `schedule_configs`: metadata semester aktif, `scheduleVersion`, `targetJpPerClass`, metadata pengesahan PDF Kepala Sekolah, & `pembudiPrograms`.
- `schedule_time_slots`: slot jam dinamis Senin–Jumat dengan `dayName`, `startMinutes`, `endMinutes`, `isTeachingSlot`.
- `teacher_subject_codes`: kode guru (`1..23`), sub-kode (`4a`, `17c`), jam `TM` & `TB` manual.
- `schedule_entries`: sel matriks kelas × jam (mendukung *multi-teacher / paralel* `assignments[]`).
- `teacher_teaching_blocks`: hasil kompilasi *Smart Block Merging* per guru saat tombol **Simpan & Publikasikan** ditekan.
- `duty_schedules`: petugas Guru Piket Harian & Piket SAPA per hari.
- `schedule_notifications`: riwayat notifikasi dengan pelacakan `readByUserIds[]`.
- `notificationPrefs`: preferensi pengingat per guru yang tersinkron dua arah antara Web & Android.
