import Foundation

struct SessionNotificationSnapshot: Equatable {
    let state: String
    let timestamp: Double
    var turnId: String = ""
    var completedAt: Double = 0
    var suppressCompletion = false
}

enum NotificationSoundRules {
    static func suppressesCompletion(provider: String, turnId: String,
                                     dispatchTurnId: String, dispatchedBy: String) -> Bool {
        provider == "codex" && !turnId.isEmpty && turnId == dispatchTurnId && dispatchedBy == "claude-code"
    }

    static func completionKey(sessionId: String, turnId: String) -> String { sessionId + "\u{1f}" + turnId }
    static func shouldPlayCompletion(
        previous: [String: SessionNotificationSnapshot],
        current: [String: SessionNotificationSnapshot],
        observationStartedAt: Double
    ) -> Bool {
        !completionKeys(current, observationStartedAt: observationStartedAt)
            .subtracting(completionKeys(previous, observationStartedAt: observationStartedAt)).isEmpty
    }

    static func completionKeys(
        _ snapshots: [String: SessionNotificationSnapshot],
        observationStartedAt: Double
    ) -> Set<String> {
        Set(snapshots.compactMap { sessionId, snapshot in
            // 声音不依赖已读状态；这里只用统一映射识别内部 done，完成证据和消费规则保持原样。
            guard !snapshot.suppressCompletion,
                  SessionMenuRules.status(state: snapshot.state, unread: true).kind == .done, !snapshot.turnId.isEmpty,
                  snapshot.completedAt.isFinite, snapshot.completedAt > 0,
                  snapshot.completedAt >= observationStartedAt else { return nil }
            return completionKey(sessionId: sessionId, turnId: snapshot.turnId)
        })
    }
}

struct CompletionSoundObserver {
    private var notified: Set<String> = []

    mutating func rekeySessions(_ aliases: [String: String]) {
        notified = Set(notified.map { key in
            guard let separator = key.firstIndex(of: "\u{1f}"), let id = aliases[String(key[..<separator])] else { return key }
            return NotificationSoundRules.completionKey(sessionId: id, turnId: String(key[key.index(after: separator)...]))
        })
    }

    mutating func consume(
        _ snapshots: [String: SessionNotificationSnapshot],
        observationStartedAt: Double
    ) -> Bool {
        !consumeKeys(snapshots, observationStartedAt: observationStartedAt).isEmpty
    }

    mutating func consumeKeys(_ snapshots: [String: SessionNotificationSnapshot], observationStartedAt: Double) -> Set<String> {
        let completed = NotificationSoundRules.completionKeys(snapshots, observationStartedAt: observationStartedAt)
        let fresh = completed.subtracting(notified)
        notified.formUnion(completed)
        return fresh
    }

    func unconsumedKeys(_ snapshots: [String: SessionNotificationSnapshot], observationStartedAt: Double) -> Set<String> {
        NotificationSoundRules.completionKeys(snapshots, observationStartedAt: observationStartedAt).subtracting(notified)
    }
}
