import Foundation
import SQLite3

/// Tiny SQLite3 wrapper (no third-party dependency). All access is serialized on `queue`.
final class SQLiteDatabase {
    private var db: OpaquePointer?
    let queue = DispatchQueue(label: "sqlite", qos: .utility)
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(url: URL) throws {
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(url.path, &handle, flags, nil) == SQLITE_OK, let h = handle else {
            let msg = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "open failed"
            throw SQLiteError.open(msg)
        }
        db = h
        try exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;")
    }

    deinit { if let db { sqlite3_close(db) } }

    enum SQLiteError: Error, LocalizedError {
        case open(String), prepare(String), step(String)
        var errorDescription: String? {
            switch self { case let .open(m), let .prepare(m), let .step(m): return "SQLite: \(m)" }
        }
    }

    enum Value {
        case null, int(Int64), double(Double), text(String)
    }

    func exec(_ sql: String) throws {
        var err: UnsafeMutablePointer<CChar>?
        if sqlite3_exec(db, sql, nil, nil, &err) != SQLITE_OK {
            let m = err.map { String(cString: $0) } ?? "exec failed"
            sqlite3_free(err)
            throw SQLiteError.step(m)
        }
    }

    @discardableResult
    func run(_ sql: String, _ params: [Value] = []) throws -> Int {
        let stmt = try prepare(sql, params)
        defer { sqlite3_finalize(stmt) }
        let rc = sqlite3_step(stmt)
        guard rc == SQLITE_DONE || rc == SQLITE_ROW else { throw SQLiteError.step(String(cString: sqlite3_errmsg(db))) }
        return Int(sqlite3_changes(db))
    }

    func query(_ sql: String, _ params: [Value] = []) throws -> [[String: Value]] {
        let stmt = try prepare(sql, params)
        defer { sqlite3_finalize(stmt) }
        var rows: [[String: Value]] = []
        let cols = Int(sqlite3_column_count(stmt))
        while true {
            let rc = sqlite3_step(stmt)
            if rc == SQLITE_DONE { break }
            guard rc == SQLITE_ROW else { throw SQLiteError.step(String(cString: sqlite3_errmsg(db))) }
            var row: [String: Value] = [:]
            for i in 0..<cols {
                let name = String(cString: sqlite3_column_name(stmt, Int32(i)))
                switch sqlite3_column_type(stmt, Int32(i)) {
                case SQLITE_INTEGER: row[name] = .int(sqlite3_column_int64(stmt, Int32(i)))
                case SQLITE_FLOAT: row[name] = .double(sqlite3_column_double(stmt, Int32(i)))
                case SQLITE_TEXT: row[name] = .text(String(cString: sqlite3_column_text(stmt, Int32(i))))
                default: row[name] = .null
                }
            }
            rows.append(row)
        }
        return rows
    }

    private func prepare(_ sql: String, _ params: [Value]) throws -> OpaquePointer {
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let s = stmt else {
            throw SQLiteError.prepare(String(cString: sqlite3_errmsg(db)))
        }
        for (i, p) in params.enumerated() {
            let idx = Int32(i + 1)
            switch p {
            case .null: sqlite3_bind_null(s, idx)
            case let .int(v): sqlite3_bind_int64(s, idx, v)
            case let .double(v): sqlite3_bind_double(s, idx, v)
            case let .text(v): sqlite3_bind_text(s, idx, v, -1, Self.transient)
            }
        }
        return s
    }
}

extension Dictionary where Key == String, Value == SQLiteDatabase.Value {
    func int(_ k: String) -> Int64? { if case let .int(v)? = self[k] { return v } else { return nil } }
    func double(_ k: String) -> Double? { if case let .double(v)? = self[k] { return v } else if case let .int(v)? = self[k] { return Double(v) } else { return nil } }
    func text(_ k: String) -> String? { if case let .text(v)? = self[k] { return v } else { return nil } }
}
