import Foundation
import Darwin

struct ClaudeStateMigrationResult {
    var changed = false
    var supersededFiles: Set<String> = []
}

enum ClaudeSessionStateMigrator {
    static func migrate(directory: String, rekey: ([String: String]) -> Bool) -> ClaudeStateMigrationResult {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: directory)
        var bytes: [String: Data] = [:]
        var records: [String: [String: Any]] = [:]
        for file in (try? fm.contentsOfDirectory(atPath: directory)) ?? [] where file.hasSuffix(".json") {
            guard let data = try? Data(contentsOf: root.appendingPathComponent(file)) else { continue }
            bytes[file] = data
            records[file] = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
        var result = ClaudeStateMigrationResult()
        for plan in ClaudeSessionIdentityRules.migrations(records) {
            // 锁忙或迁移暂失败时也只加载最新的那份，原文件留待后续重试。
            result.supersededFiles.formUnion(plan.files.filter { $0 != plan.source })
            // 与 hook 使用相同的锁，按固定顺序锁住旧文件与目标文件。
            var locks: [(URL, FileHandle)] = []
            defer {
                for (url, handle) in locks.reversed() {
                    try? handle.close()
                    try? fm.removeItem(at: url)
                }
            }
            let files = Set(plan.files + [plan.destination]).sorted()
            var locked = true
            for file in files {
                let url = root.appendingPathComponent(file + ".lock")
                let descriptor = Darwin.open(url.path, O_WRONLY | O_CREAT | O_EXCL, mode_t(0o600))
                guard descriptor >= 0 else { locked = false; break }
                let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
                locks.append((url, handle))
                if (try? handle.write(contentsOf: Data(String(ProcessInfo.processInfo.processIdentifier).utf8))) == nil {
                    locked = false; break
                }
            }
            guard locked, files.allSatisfy({ (try? Data(contentsOf: root.appendingPathComponent($0))) == bytes[$0] }) else { continue }
            do {
                if plan.needsWrite {
                    let data = try JSONSerialization.data(withJSONObject: plan.state, options: [.sortedKeys, .prettyPrinted])
                    try data.write(to: root.appendingPathComponent(plan.destination), options: .atomic)
                }
                // 未读键持久化成功后再清理旧文件，失败时保留它们供下一轮重试。
                guard rekey(plan.aliases) else { continue }
                result.supersededFiles.remove(plan.destination)
                for file in plan.files where file != plan.destination {
                    try? fm.removeItem(at: root.appendingPathComponent(file))
                    result.supersededFiles.insert(file)
                }
                result.changed = true
            } catch { continue }
        }
        return result
    }
}
