import Foundation

enum SessionVisibilityRules {
    private static let deletedThreadKeyPrefix = "codex-writing-block-deleted-thread-v1:"

    static func shouldSuppress(
        transcript: String, isInSessionIndex: Bool, provider: String = "codex", hostSessionId: String = ""
    ) -> Bool {
        if provider == "claude" { return claudeThreadURL(hostSessionId: hostSessionId) == nil }
        return transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isInSessionIndex
    }

    static func claudeThreadURL(hostSessionId: String) -> URL? {
        guard hostSessionId.hasPrefix("local_"),
              UUID(uuidString: String(hostSessionId.dropFirst(6))) != nil else { return nil }
        return URL(string: "claude://claude.ai/epitaxy/\(hostSessionId)")
    }

    static func indexedSessionIds(from jsonl: String) -> Set<String> {
        var ids: Set<String> = []
        for line in jsonl.split(whereSeparator: { $0.isNewline }) {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let id = object["id"] as? String else {
                continue
            }
            let normalized = id.trimmingCharacters(in: .whitespacesAndNewlines)
            if !normalized.isEmpty {
                ids.insert(normalized)
            }
        }
        return ids
    }

    static func deletedSessionIds(from data: Data) -> Set<String>? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let persistedState = object["electron-persisted-atom-state"] as? [String: Any] else {
            return nil
        }

        return Set(persistedState.compactMap { key, value in
            guard key.hasPrefix(deletedThreadKeyPrefix),
                  value as? Bool == true else {
                return nil
            }
            let id = String(key.dropFirst(deletedThreadKeyPrefix.count))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return id.isEmpty ? nil : id
        })
    }
}
