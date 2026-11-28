import Foundation

struct ClaudeSessionMetadata: Equatable {
    let cliSessionId: String
    let hostSessionId: String
    let title: String
    let isArchived: Bool
    let lastActivityAt: Double
    var lastFocusedAt: Double = 0
    var cwd = ""
    var originCwd = ""

    // 桌面内部格式可能变化：缺少身份字段时跳过；可选展示字段分别回退。
    static func parse(_ data: Data) -> ClaudeSessionMetadata? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let hostId = object["sessionId"] as? String,
              hostId.hasPrefix("local_"), UUID(uuidString: String(hostId.dropFirst(6))) != nil else {
            return nil
        }
        return ClaudeSessionMetadata(
            cliSessionId: object["cliSessionId"] as? String ?? "",
            hostSessionId: hostId,
            title: object["title"] as? String ?? "",
            isArchived: object["isArchived"] as? Bool ?? false,
            lastActivityAt: (object["lastActivityAt"] as? NSNumber)?.doubleValue ?? 0,
            lastFocusedAt: (object["lastFocusedAt"] as? NSNumber).map { $0.doubleValue.isFinite && $0.doubleValue > 0 ? $0.doubleValue : 0 } ?? 0,
            cwd: object["cwd"] as? String ?? "",
            originCwd: object["originCwd"] as? String ?? ""
        )
    }

    func displayTitle(fallback: String) -> String {
        title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? fallback : title
    }
}

struct ClaudeSessionMetadataSnapshot {
    var metadata: [String: ClaudeSessionMetadata] = [:]
    var deletedIds: Set<String> = []
    var missingIds: Set<String> = []
    var directoryReadable = false
}

final class ClaudeSessionMetadataStore {
    private let rootPath: String
    private(set) var latestFocusedSessionId: String?

    init(rootPath: String) {
        self.rootPath = rootPath
    }

    func metadata(for ids: Set<String>) -> [String: ClaudeSessionMetadata] {
        snapshot(for: ids.map { ClaudeSessionReference(id: $0, hostSessionId: "", cliSessionId: $0) }).metadata
    }

    func snapshot(for references: [ClaudeSessionReference]) -> ClaudeSessionMetadataSnapshot {
        latestFocusedSessionId = nil
        guard !references.isEmpty else { return ClaudeSessionMetadataSnapshot() }
        let fm = FileManager.default
        var result = ClaudeSessionMetadataSnapshot()
        var entries: [ClaudeSessionMetadata] = []
        var existingHosts: Set<String> = [], deletedHosts: Set<String> = []
        var latestFocus: Double = 0
        var latestIds: Set<String> = []
        // 固定读取 account/org/file 三层。无法完整列举目录时不推断缺失。
        guard let accounts = try? fm.contentsOfDirectory(atPath: rootPath) else { return result }
        func isDirectory(_ path: String) -> Bool {
            var directory = ObjCBool(false)
            return fm.fileExists(atPath: path, isDirectory: &directory) && directory.boolValue
        }
        for account in accounts where isDirectory((rootPath as NSString).appendingPathComponent(account)) {
            let accountPath = (rootPath as NSString).appendingPathComponent(account)
            guard let orgs = try? fm.contentsOfDirectory(atPath: accountPath) else { return result }
            for org in orgs where isDirectory((accountPath as NSString).appendingPathComponent(org)) {
                let orgPath = (accountPath as NSString).appendingPathComponent(org)
                guard let files = try? fm.contentsOfDirectory(atPath: orgPath) else { return result }
                for file in files.sorted() {
                    if let host = ClaudeSessionMetadataRules.hostId(fromFilename: file, deleted: true) { deletedHosts.insert(host); continue }
                    guard let host = ClaudeSessionMetadataRules.hostId(fromFilename: file, deleted: false) else { continue }
                    existingHosts.insert(host)
                    let path = (orgPath as NSString).appendingPathComponent(file)
                    guard let attrs = try? fm.attributesOfItem(atPath: path),
                          let size = (attrs[.size] as? NSNumber)?.intValue, size <= 2 * 1024 * 1024,
                          let data = fm.contents(atPath: path),
                          let metadata = ClaudeSessionMetadata.parse(data) else { continue }
                    // 最新焦点必须比较所有桌面会话，包含当前未被状态栏跟踪的会话。
                    if metadata.lastFocusedAt > latestFocus {
                        latestFocus = metadata.lastFocusedAt
                        latestIds = [ClaudeSessionMetadataRules.normalizedHostId(metadata.hostSessionId)!]
                    } else if metadata.lastFocusedAt > 0 && metadata.lastFocusedAt == latestFocus {
                        latestIds.insert(ClaudeSessionMetadataRules.normalizedHostId(metadata.hostSessionId)!)
                    }
                    entries.append(metadata)
                }
            }
        }
        result.directoryReadable = true
        for reference in references {
            let matched = ClaudeSessionMetadataRules.match(reference, entries: entries)
            result.metadata[reference.id] = matched
            switch ClaudeSessionMetadataRules.presence(hostSessionId: reference.hostSessionId,
                existingHosts: existingHosts, deletedHosts: deletedHosts, directoryReadable: result.directoryReadable) {
            case .deleted: result.deletedIds.insert(reference.id)
            case .missing: result.missingIds.insert(reference.id)
            case .present, .unknown: break
            }
        }
        latestFocusedSessionId = latestIds.count == 1 ? latestIds.first : nil
        return result
    }
}
