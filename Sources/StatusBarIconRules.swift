import Foundation

struct StatusBarIconSession {
    let id: String
    let provider: String
    let timestamp: Double
}

enum StatusBarIconRules {
    static let animationInterval: Double = 0.2

    static func provider(leadProvider: String?, sessions: [StatusBarIconSession]) -> String {
        leadProvider ?? sessions.max { $0.timestamp == $1.timestamp ? $0.id < $1.id : $0.timestamp < $1.timestamp }?.provider ?? "codex"
    }

    static func tone(state: String, unread: Bool, hasVisibleSession: Bool) -> SessionRowStatus.Tone {
        hasVisibleSession ? SessionMenuRules.status(state: state, label: "", unread: unread).tone : .none
    }

    static func shouldAnimate(style: String, tone: SessionRowStatus.Tone) -> Bool {
        style == "default" && tone == .blue
    }

    static func opacity(tone: SessionRowStatus.Tone, warning: Bool, frame: Int) -> Double {
        guard tone == .blue else { return 1 }
        if warning { return frame % 2 == 0 ? 1 : 0.12 }
        return 0.8 + 0.2 * cos(Double(frame % 16) * 2 * .pi / 16)
    }
}
