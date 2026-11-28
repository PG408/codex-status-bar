import Foundation

struct MenuSessionSnapshot {
    let id: String
    let project: String
    let state: String
    var unread = false
}

struct MenuSessionSection: Equatable {
    let title: String
    let ids: [String]
}

struct SessionRowStatus: Equatable {
    enum Tone: String { case red, orange, blue, green, none }
    let text: String
    let tone: Tone
}

enum SessionMenuRules {
    static func needsYou(_ state: String) -> Bool { ["permission", "needs_input"].contains(state) }

    static func summary(_ sessions: [MenuSessionSnapshot]) -> String {
        let attention = sessions.filter { needsYou($0.state) }.count
        let running = sessions.filter { ["thinking", "tool", "compacting"].contains($0.state) }.count
        let unread = sessions.filter(\.unread).count
        if attention == 0 && running == 0 && unread == 0 { return "All idle" }
        return [running > 0 ? "\(running) running" : nil, attention > 0 ? "\(attention) needs you" : nil,
                unread > 0 ? "\(unread) done" : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func sections(_ sessions: [MenuSessionSnapshot]) -> [MenuSessionSection] {
        var result: [MenuSessionSection] = []
        let attention = sessions.filter { needsYou($0.state) }.map(\.id)
        if !attention.isEmpty { result.append(MenuSessionSection(title: "Needs You", ids: attention)) }
        var order: [String] = []
        var projects: [String: [String]] = [:]
        for session in sessions where !needsYou(session.state) {
            let trimmed = session.project.trimmingCharacters(in: .whitespacesAndNewlines)
            let project = trimmed.isEmpty ? "Other" : trimmed
            if projects[project] == nil { order.append(project) }
            projects[project, default: []].append(session.id)
        }
        result += order.map { MenuSessionSection(title: $0, ids: projects[$0] ?? []) }
        return result
    }

    static func status(state: String, label: String, unread: Bool = false) -> SessionRowStatus {
        let text = label.trimmingCharacters(in: .whitespacesAndNewlines)
        switch state {
        case "permission": return SessionRowStatus(text: text.isEmpty ? "Awaiting permission" : text, tone: .red)
        case "needs_input": return SessionRowStatus(text: text.isEmpty ? "Needs input" : text, tone: .orange)
        case "done": return SessionRowStatus(text: "Done", tone: unread ? .green : .none)
        case "idle": return SessionRowStatus(text: unread ? "Done" : "Idle", tone: unread ? .green : .none)
        case "waiting": return SessionRowStatus(text: text.isEmpty ? "Waiting" : text, tone: .none)
        default:
            let fallback = state == "tool" ? "Using tool" : state == "compacting" ? "Compacting" : state == "subagent" ? "Subagent" : "Thinking"
            return SessionRowStatus(text: text.isEmpty ? fallback : text, tone: .blue)
        }
    }

    static func applicationBundleId(provider: String) -> String {
        provider == "claude" ? "com.anthropic.claudefordesktop" : "com.openai.codex"
    }

    static func sourceAbbreviation(provider: String) -> String { provider == "claude" ? "Cl" : "Cx" }
    static func menuBarIcon(provider: String, style: String = "default", hasPet: Bool = false) -> String {
        if style == "pet" && hasPet { return "pet" }
        return provider == "claude" ? "neutralClaude" : "codexTemplate"
    }
    static func surfaceTag(provider: String, desktop: Bool, cli: Bool) -> String {
        provider == "claude" || desktop || !cli ? "" : "CLI"
    }
}

enum LegacyApplicationRules {
    static func shouldTerminate(bundleIdentifier: String, appName: String, executableName: String,
                                pid: Int32, currentPid: Int32) -> Bool {
        guard pid != currentPid else { return false }
        return bundleIdentifier == "gaobo.gl.codex-status-bar" ||
            (appName == "CodexStatusBar.app" && executableName == "CodexStatusBar")
    }
}
