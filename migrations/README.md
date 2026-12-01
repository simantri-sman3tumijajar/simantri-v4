# Cloudflare D1 Database Migrations - SiMantri

Folder ini berisi skrip migrasi terstruktur untuk **Cloudflare D1 Database** pada aplikasi SiMantri (SMAN 3 Tumijajar).

## Struktur File
- `0001_initial_schema.sql`: Skema inisial tabel inti (`students`, `teachers`, `assessments`, `attendance`, `simantri_state`, `app_state_meta`, dan `sync_events`) lengkap dengan indexing performa tinggi.
- `../functions/api/schema.sql`: Master file D1 SQL yang dapat langsung dieksekusi atau dirujuk oleh Cloudflare Pages Functions.

## Menjalankan Migrasi

### 1. Migrasi Lingkungan Lokal (Local Development)
```bash
npx wrangler d1 migrations apply DB --local
```

### 2. Migrasi Lingkungan Produksi (Cloudflare D1 Production)
```bash
npx wrangler d1 migrations apply DB --remote
```

### 3. Membuat File Migrasi Baru
```bash
npx wrangler d1 migrations create DB <nama_migrasi>
```
File baru akan dibuat secara otomatis di dalam folder `migrations/` dengan penomoran urut (misalnya `0002_add_cbt_columns.sql`).
