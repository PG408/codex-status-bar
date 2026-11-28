import Foundation

struct ClaudeStateMigrationPlan {
    let destination: String
    let source: String
    let files: [String]
    let state: [String: Any]
    let needsWrite: Bool

    var aliases: [String: String] {
        let identity = (destination as NSString).deletingPathExtension
        return Dictionary(uniqueKeysWithValues: files.map { (($0 as NSString).deletingPathExtension, identity) })
    }
}

enum ClaudeSessionIdentityRules {
    static func migrations(_ records: [String: [String: Any]]) -> [ClaudeStateMigrationPlan] {
        var groups: [String: [String]] = [:]
        for (file, state) in records where state["provider"] as? String == "claude" {
            guard let host = ClaudeSessionMetadataRules.normalizedHostId(state["hostSessionId"] as? String ?? "") else { continue }
            groups[host, default: []].append(file)
        }
        return groups.keys.sorted().compactMap { host in
            let destination = "claude-" + host + ".json"
            let files = groups[host]!.sorted()
            let source = files.max { left, right in
                let a = (records[left]?["ts"] as? NSNumber)?.doubleValue ?? 0
                let b = (records[right]?["ts"] as? NSNumber)?.doubleValue ?? 0
                if a != b { return a < b }
                if left == destination || right == destination { return right == destination }
                return left < right
            }!
            var state = records[source]!
            let oldId = state["sessionId"] as? String ?? ""
            let needsWrite = source != destination || oldId != host || state["cliSessionId"] == nil
            guard files.contains(where: { $0 != destination }) || needsWrite else { return nil }
            state["sessionId"] = host
            state["hostSessionId"] = host
            state["cliSessionId"] = state["cliSessionId"] ?? (oldId == host ? "" : oldId)
            return ClaudeStateMigrationPlan(destination: destination, source: source, files: files,
                                            state: state, needsWrite: needsWrite)
        }
    }
}
