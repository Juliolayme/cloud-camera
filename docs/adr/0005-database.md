# ADR-0005: Giữ SQLite

Trạng thái: chấp nhận.

5–20 người, 1 container, vài trăm bản ghi/tháng → SQLite WAL đủ và đơn giản để backup (copy file sau `PRAGMA wal_checkpoint`). Các repository chỉ dùng SQL thuần qua better-sqlite3; chuyển Postgres sau này là cơ học. Migration: `SCHEMA_SQL` (CREATE IF NOT EXISTS) + danh sách `ALTER TABLE` có kiểm tra cột trong `lib/server/db.ts` (`migrate` CLI gọi cùng hàm).
