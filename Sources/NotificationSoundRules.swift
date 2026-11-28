import Foundation

struct SessionNotificationSnapshot: Equatable {
    let state: String
    let timestamp: Double
    var turnId: String = ""
    var completedAt: Double = 0
}

enum NotificationSoundRules {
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
            guard snapshot.state == "done", !snapshot.turnId.isEmpty,
                  snapshot.completedAt.isFinite, snapshot.completedAt > 0,
                  snapshot.completedAt >= observationStartedAt else { return nil }
            return sessionId + "\u{1f}" + snapshot.turnId
        })
    }
}

struct CompletionSoundObserver {
    private var notified: Set<String> = []

    mutating func consume(
        _ snapshots: [String: SessionNotificationSnapshot],
        observationStartedAt: Double
    ) -> Bool {
        let completed = NotificationSoundRules.completionKeys(snapshots, observationStartedAt: observationStartedAt)
        let hasNewCompletion = !completed.subtracting(notified).isEmpty
        notified.formUnion(completed)
        return hasNewCompletion
    }
}
