import Foundation

struct MenuSessionSnapshot {
    let id: String
    let project: String
    let state: String
    var unread = false
    var directory = ""
    var lastPromptAt: Double = 0
    var timestamp: Double = 0
}

struct MenuSessionSection: Equatable {
    let title: String
    let ids: [String]
}

struct SessionRowStatus: Equatable {
    enum Tone: String { case red, orange, blue, green, none }
    enum Kind: String { case running = "Running", needsAuth = "Needs auth", needsInput = "Needs input", done = "Done", idle = "Idle" }
    let kind: Kind
    var text: String { kind.rawValue }
    var tone: Tone {
        switch kind {
        case .running: return .blue
        case .needsAuth: return .red
        case .needsInput: return .orange
        case .done: return .green
        case .idle: return .none
        }
    }
}

enum SessionMenuRules {
    static func promptTime(_ lastPromptAt: Double, timestamp: Double) -> Double {
        lastPromptAt.isFinite && lastPromptAt > 0 ? lastPromptAt : (timestamp.isFinite ? timestamp : 0)
    }

    static func attentionSymbol(state: String) -> String? {
        switch status(state: state).kind {
        case .needsAuth: return "hand.raised.fill"
        case .needsInput: return "questionmark.bubble.fill"
        default: return nil
        }
    }
    static func needsYou(_ state: String) -> Bool { [.needsAuth, .needsInput].contains(status(state: state).kind) }

    static func normalizedDirectory(_ value: String) -> String? {
        let path = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard path.hasPrefix("/") else { return nil }
        var components: [Substring] = []
        for component in path.split(separator: "/") {
            if component == "." { continue }
            if component == ".." { if !components.isEmpty { components.removeLast() } }
            else { components.append(component) }
        }
        return "/" + components.joined(separator: "/")
    }

    static func projectDirectory(provider: String, claudeCwd: String = "", claudeOriginCwd: String = "",
                                 codexCwd: String = "") -> String {
        let candidates = provider == "claude" ? [claudeCwd, claudeOriginCwd] : [codexCwd]
        return candidates.compactMap { normalizedDirectory($0) }.first ?? ""
    }

    static func summary(_ sessions: [MenuSessionSnapshot]) -> String {
        let states = sessions.map { status(state: $0.state, unread: $0.unread).kind }
        let attention = states.filter { [.needsAuth, .needsInput].contains($0) }.count
        let running = states.filter { $0 == .running }.count
        let unread = states.filter { $0 == .done }.count
        if attention == 0 && running == 0 && unread == 0 { return "All idle" }
        return [running > 0 ? "\(running) running" : nil, attention > 0 ? "\(attention) needs you" : nil,
                unread > 0 ? "\(unread) done" : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func sections(_ sessions: [MenuSessionSnapshot]) -> [MenuSessionSection] {
        var result: [MenuSessionSection] = []
        let grouped = sessions.sorted {
            let a = promptTime($0.lastPromptAt, timestamp: $0.timestamp), b = promptTime($1.lastPromptAt, timestamp: $1.timestamp)
            return a == b ? $0.id < $1.id : a > b
        }
        let directories = Set(grouped.compactMap { normalizedDirectory($0.directory) })
        var order: [String] = []
        var projects: [String: [String]] = [:]
        var titles: [String: String] = [:]
        for session in grouped {
            let trimmed = session.project.trimmingCharacters(in: .whitespacesAndNewlines)
            let key: String
            let title: String
            if let directory = normalizedDirectory(session.directory) {
                let outer = directories.filter { directory == $0 || directory.hasPrefix($0 == "/" ? "/" : $0 + "/") }
                    .min { $0.count < $1.count } ?? directory
                key = "path:" + outer
                title = (outer as NSString).lastPathComponent
            } else {
                title = trimmed.isEmpty ? "Other" : trimmed
                key = "name:" + title
            }
            if projects[key] == nil { order.append(key); titles[key] = title }
            projects[key, default: []].append(session.id)
        }
        result += order.map { MenuSessionSection(title: titles[$0]!, ids: projects[$0] ?? []) }
        return result
    }

    static func status(state: String, unread: Bool = false) -> SessionRowStatus {
        switch state {
        case "thinking", "tool", "compacting", "subagent": return SessionRowStatus(kind: .running)
        case "permission": return SessionRowStatus(kind: .needsAuth)
        case "needs_input": return SessionRowStatus(kind: .needsInput)
        case "done": return SessionRowStatus(kind: unread ? .done : .idle)
        default: return SessionRowStatus(kind: .idle)
        }
    }

    static func applicationBundleId(provider: String) -> String {
        provider == "claude" ? "com.anthropic.claudefordesktop" : "com.openai.codex"
    }

    static func sourceAbbreviation(provider: String) -> String { provider == "claude" ? "Cl" : "Cx" }
    static func menuBarIcon(provider: String, style: String = "default", hasPet: Bool = false) -> String {
        if style == "pet" && hasPet { return "pet" }
        return "application"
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
