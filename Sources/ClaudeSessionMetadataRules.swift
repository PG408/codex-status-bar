import Foundation

struct ClaudeSessionReference {
    let id: String
    let hostSessionId: String
    let cliSessionId: String
}

enum ClaudeMetadataPresence { case present, deleted, missing, unknown }

enum ClaudeSessionMetadataRules {
    static let missingGracePeriod: Double = 600

    static func normalizedHostId(_ id: String) -> String? {
        guard id.hasPrefix("local_"), let uuid = UUID(uuidString: String(id.dropFirst(6))) else { return nil }
        return "local_" + uuid.uuidString.lowercased()
    }

    static func hostId(fromFilename file: String, deleted: Bool) -> String? {
        if deleted {
            guard file.hasPrefix("deleted_") else { return nil }
            return normalizedHostId("local_" + file.dropFirst(8))
        }
        guard file.hasSuffix(".json") else { return nil }
        return normalizedHostId(String(file.dropLast(5)))
    }

    static func presence(hostSessionId: String, existingHosts: Set<String>, deletedHosts: Set<String>,
                         directoryReadable: Bool) -> ClaudeMetadataPresence {
        guard directoryReadable, let host = normalizedHostId(hostSessionId) else { return .unknown }
        if deletedHosts.contains(host) { return .deleted }
        return existingHosts.contains(host) ? .present : .missing
    }

    static func match(_ reference: ClaudeSessionReference, entries: [ClaudeSessionMetadata]) -> ClaudeSessionMetadata? {
        if let host = normalizedHostId(reference.hostSessionId),
           let direct = entries.filter({ normalizedHostId($0.hostSessionId) == host })
            .max(by: { $0.lastActivityAt < $1.lastActivityAt }) { return direct }
        guard !reference.cliSessionId.isEmpty else { return nil }
        return entries.filter { $0.cliSessionId == reference.cliSessionId }.max { $0.lastActivityAt < $1.lastActivityAt }
    }

    static func missingObservations(previous: [String: Double], missingIds: Set<String>,
                                    directoryReadable: Bool, now: Double) -> [String: Double] {
        // 读取中断不构成持续缺失证据，恢复后重新观察，避免误隐藏。
        guard directoryReadable else { return [:] }
        return Dictionary(uniqueKeysWithValues: missingIds.map { ($0, previous[$0] ?? now) })
    }

    static func shouldHideMissing(since: Double?, now: Double, state: String) -> Bool {
        guard let since, now - since > missingGracePeriod else { return false }
        return ["idle", "done"].contains(state)
    }
}
