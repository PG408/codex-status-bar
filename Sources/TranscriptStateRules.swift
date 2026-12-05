import Foundation

enum TranscriptTerminalState: Equatable {
    case none
    case completed
    case interrupted
}

enum TranscriptTurnState: Equatable {
    case unknown
    case running
    case completed
    case interrupted
}

struct TranscriptTurnSnapshot: Equatable {
    let state: TranscriptTurnState
    let timestamp: Double

    static let unknown = TranscriptTurnSnapshot(state: .unknown, timestamp: 0)
}

enum TranscriptStateRules {
    // 待处理 ID 由 Stop 保存；只需在现有尾部读取中确认终止通知，不重复扫描启动历史。
    static func backgroundCompletionTimestamp(in text: String, pending: [String], after activityAt: Double, now: Double) -> Double {
        guard !pending.isEmpty, activityAt > 0 else { return 0 }
        let notification = try! NSRegularExpression(pattern: "<task-notification>(.*?)</task-notification>", options: .dotMatchesLineSeparators)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let seconds = ISO8601DateFormatter()
        var finished = Set<String>()
        var latestActivity = activityAt
        for line in text.split(separator: "\n") {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  object["isSidechain"] as? Bool != true else { continue }
            let date = object["timestamp"] as? String ?? ""
            let timestamp = (formatter.date(from: date) ?? seconds.date(from: date))?.timeIntervalSince1970 ?? 0
            latestActivity = max(latestActivity, timestamp)
            let message = object["message"] as? [String: Any]
            let content = message?["content"] as? String ?? (message?["content"] as? [[String: Any]])?
                .compactMap { $0["text"] as? String }.joined(separator: "\n") ?? ""
            if timestamp > activityAt && ["[Request interrupted by user]", "[Request interrupted by user for tool use]"].contains(content.trimmingCharacters(in: .whitespacesAndNewlines)) { return 0 }
            let range = NSRange(content.startIndex..., in: content)
            for match in notification.matches(in: content, range: range) {
                guard let bodyRange = Range(match.range(at: 1), in: content) else { continue }
                let body = String(content[bodyRange])
                func tag(_ name: String) -> String {
                    let regex = try! NSRegularExpression(pattern: "<\(name)>(.*?)</\(name)>", options: .dotMatchesLineSeparators)
                    guard let match = regex.firstMatch(in: body, range: NSRange(body.startIndex..., in: body)),
                          let range = Range(match.range(at: 1), in: body) else { return "" }
                    return String(body[range]).trimmingCharacters(in: .whitespacesAndNewlines)
                }
                guard ["completed", "failed", "killed", "stopped"].contains(tag("status")) else { continue }
                if !tag("tool-use-id").isEmpty { finished.insert("tool:" + tag("tool-use-id")) }
                if !tag("task-id").isEmpty { finished.insert("task:" + tag("task-id")) }
            }
        }
        let completedAt = latestActivity + 120
        return Set(pending).isSubset(of: finished) && now >= completedAt ? completedAt : 0
    }

    // 只恢复旧版 PreCompact 重启计时的形状；正常压缩继续使用原任务起点，不走此路径。
    static func idleClaudeCompactionTerminalState(
        in text: String, after promptTimestamp: Double, before compactTimestamp: Double, turnId: String
    ) -> TranscriptTerminalState {
        guard promptTimestamp > 0, compactTimestamp > promptTimestamp, !turnId.isEmpty else { return .none }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let seconds = ISO8601DateFormatter()
        var currentTurn = ""
        var candidate = ""
        var completed = false
        for line in text.split(separator: "\n") {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                candidate = ""; completed = false
                continue
            }
            guard object["isSidechain"] as? Bool != true, object["isMeta"] as? Bool != true,
                  object["isCompactSummary"] as? Bool != true,
                  let date = object["timestamp"] as? String,
                  let timestamp = (fractional.date(from: date) ?? seconds.date(from: date))?.timeIntervalSince1970,
                  timestamp > promptTimestamp else { continue }
            let prompt = object["promptId"] as? String ?? object["turnPromptId"] as? String ?? ""
            if !prompt.isEmpty { currentTurn = prompt }
            switch object["type"] as? String {
            case "user", "api-request":
                candidate = ""; completed = false
            case "assistant":
                candidate = ""; completed = false
                if currentTurn == turnId, timestamp < compactTimestamp,
                   let message = object["message"] as? [String: Any],
                   message["stop_reason"] as? String == "end_turn" {
                    candidate = object["uuid"] as? String ?? ""
                }
            case "system" where object["subtype"] as? String == "stop_hook_summary":
                completed = !candidate.isEmpty && currentTurn == turnId && timestamp < compactTimestamp &&
                    object["parentUuid"] as? String == candidate && object["preventedContinuation"] as? Bool == false
                if !completed { candidate = "" }
            default:
                break
            }
        }
        return completed ? .completed : .none
    }

    static func terminalState(
        in text: String, after stateTimestamp: Double, provider: String = "codex", turnId: String = ""
    ) -> TranscriptTerminalState {
        switch terminalSnapshot(in: text, after: stateTimestamp, provider: provider, turnId: turnId).state {
        case .completed: return .completed
        case .interrupted: return .interrupted
        default: return .none
        }
    }

    static func terminalSnapshot(
        in text: String, after stateTimestamp: Double, provider: String = "codex", turnId: String = ""
    ) -> TranscriptTurnSnapshot {
        if provider == "claude" {
            return claudeTerminalSnapshot(in: text, after: stateTimestamp, turnId: turnId)
        }
        var latestTimestamp = stateTimestamp
        var latestState = TranscriptTurnState.unknown

        for line in text.split(separator: "\n") {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  object["type"] as? String == "event_msg",
                  let payload = object["payload"] as? [String: Any],
                  let event = payload["type"] as? String,
                  ["task_started", "task_complete", "turn_aborted"].contains(event),
                  let timestamp = eventTimestamp(object: object, payload: payload, event: event),
                  timestamp > latestTimestamp else {
                continue
            }

            latestTimestamp = timestamp
            switch event {
            case "task_complete":
                latestState = .completed
            case "turn_aborted":
                latestState = .interrupted
            default:
                latestState = .running
            }
        }

        return TranscriptTurnSnapshot(state: latestState, timestamp: latestTimestamp)
    }

    private static func claudeTerminalSnapshot(
        in text: String, after stateTimestamp: Double, turnId: String
    ) -> TranscriptTurnSnapshot {
        var latestTimestamp = stateTimestamp
        var latestState = TranscriptTurnState.unknown
        let markers: Set<String> = [
            "[Request interrupted by user]", "[Request interrupted by user for tool use]",
        ]
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let secondsFormatter = ISO8601DateFormatter()
        for line in text.split(separator: "\n") {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  object["type"] as? String == "user", object["isSidechain"] as? Bool != true,
                  object["isMeta"] as? Bool != true,
                  let message = object["message"] as? [String: Any],
                  let timestampText = object["timestamp"] as? String,
                  let timestamp = (formatter.date(from: timestampText) ?? secondsFormatter.date(from: timestampText))?
                    .timeIntervalSince1970, timestamp > latestTimestamp else { continue }
            let promptId = object["promptId"] as? String ?? object["turnPromptId"] as? String ?? ""
            if !turnId.isEmpty, !promptId.isEmpty, promptId != turnId { continue }
            let content: String
            if let text = message["content"] as? String {
                content = text
            } else if let blocks = message["content"] as? [[String: Any]] {
                content = blocks.filter { $0["type"] as? String == "text" }
                    .compactMap { $0["text"] as? String }.joined(separator: "\n")
            } else {
                continue
            }
            let normalized = content.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !normalized.isEmpty else { continue }
            latestTimestamp = timestamp
            latestState = markers.contains(normalized) ? .interrupted : .running
        }
        return TranscriptTurnSnapshot(state: latestState, timestamp: latestTimestamp)
    }

    static func turnState(in text: String) -> TranscriptTurnState {
        turnSnapshot(in: text).state
    }

    static func turnSnapshot(
        in text: String,
        after previous: TranscriptTurnSnapshot = .unknown
    ) -> TranscriptTurnSnapshot {
        var latest = previous

        for line in text.split(separator: "\n") {
            guard let data = String(line).data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  object["type"] as? String == "event_msg",
                  let payload = object["payload"] as? [String: Any],
                  let event = payload["type"] as? String,
                  ["task_started", "task_complete", "turn_aborted"].contains(event),
                  let timestamp = turnEventTimestamp(object: object, payload: payload, event: event),
                  timestamp > latest.timestamp else {
                continue
            }

            let state: TranscriptTurnState
            switch event {
            case "task_started":
                state = .running
            case "task_complete":
                state = .completed
            default:
                state = .interrupted
            }
            latest = TranscriptTurnSnapshot(state: state, timestamp: timestamp)
        }

        return latest
    }

    private static func turnEventTimestamp(
        object: [String: Any],
        payload: [String: Any],
        event: String
    ) -> Double? {
        if let value = object["timestamp"] as? String,
           let timestamp = ISO8601DateFormatter().date(from: value)?.timeIntervalSince1970 {
            return timestamp
        }
        return eventTimestamp(object: object, payload: payload, event: event)
    }

    private static func eventTimestamp(
        object: [String: Any],
        payload: [String: Any],
        event: String
    ) -> Double? {
        let payloadKey = event == "task_started" ? "started_at" : "completed_at"
        if let timestamp = (payload[payloadKey] as? NSNumber)?.doubleValue {
            return timestamp
        }
        guard let value = object["timestamp"] as? String else { return nil }
        return ISO8601DateFormatter().date(from: value)?.timeIntervalSince1970
    }
}
