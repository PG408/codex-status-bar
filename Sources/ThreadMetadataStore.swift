import Foundation
import SQLite3

struct ThreadMetadata {
    let id: String
    let archived: Bool
    let archivedAt: Double
    var cwd = ""
}

struct SubagentThreadMetadata: Equatable {
    let id: String
    let rolloutPath: String
}

final class ThreadMetadataStore {
    private let sqlitePath: String
    private var lastMTime: Date = .distantPast
    private var lastIdsKey = ""
    private var cache: [String: ThreadMetadata] = [:]
    private var lastParentIdsKey = ""
    private var lastSubagentMTime: Date = .distantPast
    private var subagentCache: [String: [SubagentThreadMetadata]] = [:]

    init(sqlitePath: String) {
        self.sqlitePath = sqlitePath
    }

    func containsThread(_ id: String) -> Bool {
        guard !id.isEmpty else { return false }
        var db: OpaquePointer?
        guard sqlite3_open_v2(sqlitePath, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK,
              let db else {
            if db != nil { sqlite3_close(db) }
            return false
        }
        defer { sqlite3_close(db) }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "select 1 from threads where id = ? limit 1", -1, &statement, nil) == SQLITE_OK,
              let statement else { return false }
        defer { sqlite3_finalize(statement) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        sqlite3_bind_text(statement, 1, id, -1, transient)
        return sqlite3_step(statement) == SQLITE_ROW
    }

    // 回执单独只读查询，避免缓存遗漏 WAL 内的焦点变化；无行和 NULL 必须区分。
    func readThreadIds(for ids: [String]) -> Set<String> {
        let cleanIds = Array(Set(ids.filter { !$0.isEmpty })).sorted()
        guard !cleanIds.isEmpty else { return [] }
        var db: OpaquePointer?
        guard sqlite3_open_v2(sqlitePath, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK, let db else {
            if db != nil { sqlite3_close(db) }
            return []
        }
        defer { sqlite3_close(db) }
        let placeholders = Array(repeating: "?", count: cleanIds.count).joined(separator: ",")
        let sql = "select thread_id, first_unread_turn, revision, last_published_turn from thread_read_receipts where thread_id in (\(placeholders))"
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else { return [] }
        defer { sqlite3_finalize(statement) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (index, id) in cleanIds.enumerated() { sqlite3_bind_text(statement, Int32(index + 1), id, -1, transient) }
        var result: Set<String> = []
        while sqlite3_step(statement) == SQLITE_ROW {
            if sqlite3_column_type(statement, 1) == SQLITE_NULL, let id = sqlite3_column_text(statement, 0) {
                result.insert(String(cString: id))
            }
        }
        return result
    }

    func metadata(for ids: [String]) -> [String: ThreadMetadata] {
        let cleanIds = Array(Set(ids.filter { !$0.isEmpty })).sorted()
        let idsKey = cleanIds.joined(separator: "\u{1f}")
        guard !cleanIds.isEmpty else {
            cache.removeAll()
            lastIdsKey = ""
            lastMTime = .distantPast
            return [:]
        }

        guard let mtime = databaseMTime() else {
            cache.removeAll()
            lastIdsKey = idsKey
            lastMTime = .distantPast
            return [:]
        }

        if mtime == lastMTime, idsKey == lastIdsKey {
            return cache
        }

        lastMTime = mtime
        lastIdsKey = idsKey
        cache = readMetadata(ids: cleanIds)
        return cache
    }

    func subagentThreads(for parentIds: [String]) -> [String: [SubagentThreadMetadata]] {
        let cleanIds = Array(Set(parentIds.filter { !$0.isEmpty })).sorted()
        let idsKey = cleanIds.joined(separator: "\u{1f}")
        guard !cleanIds.isEmpty else {
            subagentCache.removeAll()
            lastParentIdsKey = ""
            lastSubagentMTime = .distantPast
            return [:]
        }

        guard let mtime = databaseMTime() else {
            subagentCache.removeAll()
            lastParentIdsKey = idsKey
            lastSubagentMTime = .distantPast
            return [:]
        }

        if mtime == lastSubagentMTime, idsKey == lastParentIdsKey {
            return subagentCache
        }

        lastSubagentMTime = mtime
        lastParentIdsKey = idsKey
        subagentCache = readSubagentThreads(parentIds: cleanIds)
        return subagentCache
    }

    private func databaseMTime() -> Date? {
        let fm = FileManager.default
        guard let attrs = try? fm.attributesOfItem(atPath: sqlitePath),
              let baseMTime = attrs[.modificationDate] as? Date else {
            return nil
        }

        return [sqlitePath + "-wal", sqlitePath + "-shm"].reduce(baseMTime) { current, path in
            guard let attrs = try? fm.attributesOfItem(atPath: path),
                  let mtime = attrs[.modificationDate] as? Date else {
                return current
            }
            return max(current, mtime)
        }
    }

    private func readMetadata(ids: [String]) -> [String: ThreadMetadata] {
        var db: OpaquePointer?
        guard sqlite3_open_v2(sqlitePath, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK,
              let db else {
            if db != nil { sqlite3_close(db) }
            return [:]
        }
        defer { sqlite3_close(db) }

        let placeholders = Array(repeating: "?", count: ids.count).joined(separator: ",")
        let sql = "select id, archived, archived_at, cwd from threads where id in (\(placeholders))"
        var statement: OpaquePointer?
        let hasCwd = sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK
        if !hasCwd {
            // 旧 schema 缺少 cwd 时仍保留归档信息。
            sqlite3_finalize(statement)
            statement = nil
            let legacySQL = "select id, archived, archived_at from threads where id in (\(placeholders))"
            guard sqlite3_prepare_v2(db, legacySQL, -1, &statement, nil) == SQLITE_OK else { return [:] }
        }
        guard let statement else { return [:] }
        defer { sqlite3_finalize(statement) }

        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (index, id) in ids.enumerated() {
            sqlite3_bind_text(statement, Int32(index + 1), id, -1, transient)
        }

        var result: [String: ThreadMetadata] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let rawId = sqlite3_column_text(statement, 0) else { continue }
            let id = String(cString: rawId)
            let archived = sqlite3_column_int(statement, 1) != 0
            let archivedAt = sqlite3_column_type(statement, 2) == SQLITE_NULL ? 0 : sqlite3_column_double(statement, 2)
            let cwd = hasCwd ? sqlite3_column_text(statement, 3).map { String(cString: $0) } ?? "" : ""
            result[id] = ThreadMetadata(id: id, archived: archived, archivedAt: archivedAt, cwd: cwd)
        }
        return result
    }

    private func readSubagentThreads(parentIds: [String]) -> [String: [SubagentThreadMetadata]] {
        var db: OpaquePointer?
        guard sqlite3_open_v2(sqlitePath, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK,
              let db else {
            if db != nil { sqlite3_close(db) }
            return [:]
        }
        defer { sqlite3_close(db) }

        let placeholders = Array(repeating: "?", count: parentIds.count).joined(separator: ",")
        let sql = """
            select e.parent_thread_id, e.child_thread_id, t.rollout_path
            from thread_spawn_edges e
            join threads t on t.id = e.child_thread_id
            where e.parent_thread_id in (\(placeholders))
            """
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK,
              let statement else {
            return [:]
        }
        defer { sqlite3_finalize(statement) }

        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (index, id) in parentIds.enumerated() {
            sqlite3_bind_text(statement, Int32(index + 1), id, -1, transient)
        }

        var result: [String: [SubagentThreadMetadata]] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let rawParentId = sqlite3_column_text(statement, 0),
                  let rawChildId = sqlite3_column_text(statement, 1),
                  let rawRolloutPath = sqlite3_column_text(statement, 2) else {
                continue
            }
            let parentId = String(cString: rawParentId)
            result[parentId, default: []].append(SubagentThreadMetadata(
                id: String(cString: rawChildId),
                rolloutPath: String(cString: rawRolloutPath)
            ))
        }
        return result
    }
}
