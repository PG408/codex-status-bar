import Foundation

enum StateMigrationRules {
    static func isValid(_ object: [String: Any], now: Double) -> Bool {
        guard let state = object["state"] as? String,
              (["thinking", "tool", "compacting", "permission", "needs_input", "waiting", "done", "idle"].contains(state) ||
               (state == "background" && object["provider"] as? String == "claude")),
              let timestamp = (object["ts"] as? NSNumber)?.doubleValue,
              timestamp.isFinite, timestamp > 0 else { return false }
        return !SessionStateRules.shouldRemoveSession(ts: timestamp, now: now)
    }

    static func shouldCopy(valid: Bool, destinationExists: Bool) -> Bool {
        valid && !destinationExists
    }
}

struct StateMigrationResult {
    var copied = 0
    var skipped = 0
    var errors: [String] = []
    var alreadyMigrated = false
}

enum StateDirectoryMigrator {
    static func migrateIfNeeded(sourceDirectory: String, targetDirectory: String,
                                now: Double = Date().timeIntervalSince1970) -> StateMigrationResult {
        var result = StateMigrationResult()
        let fm = FileManager.default
        let target = URL(fileURLWithPath: targetDirectory).standardizedFileURL
        let source = URL(fileURLWithPath: sourceDirectory).standardizedFileURL
        let marker = target.deletingLastPathComponent().appendingPathComponent(".legacy-state-migration-v1")
        guard source != target else { return result }
        if fm.fileExists(atPath: marker.path) {
            result.alreadyMigrated = true
            return result
        }
        do {
            try fm.createDirectory(at: target, withIntermediateDirectories: true)
            let files = fm.fileExists(atPath: source.path) ? try fm.contentsOfDirectory(atPath: source.path) : []
            for file in files.sorted() where file.hasSuffix(".json") {
                let original = source.appendingPathComponent(file)
                let destination = target.appendingPathComponent(file)
                do {
                    let attrs = try fm.attributesOfItem(atPath: original.path)
                    guard attrs[.type] as? FileAttributeType == .typeRegular else { result.skipped += 1; continue }
                    let data = try Data(contentsOf: original)
                    let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                    let valid = object.map { StateMigrationRules.isValid($0, now: now) } ?? false
                    guard StateMigrationRules.shouldCopy(valid: valid, destinationExists: fm.fileExists(atPath: destination.path)) else {
                        result.skipped += 1
                        continue
                    }
                    let temporary = target.appendingPathComponent(".migration-" + UUID().uuidString)
                    defer { try? fm.removeItem(at: temporary) }
                    try data.write(to: temporary, options: .atomic)
                    try fm.moveItem(at: temporary, to: destination)
                    result.copied += 1
                } catch { result.errors.append(file + ": " + error.localizedDescription) }
            }
            // 有错误时不记完成标记，下一次启动可重试；旧目录只读。
            if result.errors.isEmpty { try Data("1\n".utf8).write(to: marker, options: .atomic) }
        } catch { result.errors.append(error.localizedDescription) }
        return result
    }
}
