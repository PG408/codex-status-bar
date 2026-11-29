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

struct MenuSummaryTag: Equatable {
    let text: String
    let tone: SessionRowStatus.Tone
}

struct MenuRowMeasurement {
    let title: CGFloat
    var accessories: CGFloat = 0
}

struct MenuGroupMeasurement {
    let title: CGFloat
    let count: CGFloat
}

struct MenuWidthMeasurements {
    var rows: [MenuRowMeasurement] = []
    var groups: [MenuGroupMeasurement] = []
    var summaryTags: [CGFloat] = []
    var timeColumn: CGFloat = 0
    var heading: CGFloat = 0
    var nativeItems: CGFloat = 0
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
    static let minimumMenuWidth: CGFloat = 260
    static let rowTitleInset: CGFloat = 46
    static let rowTimeGap: CGFloat = 24
    static let rowRightInset: CGFloat = 12

    static func menuWidth(_ measured: MenuWidthMeasurements, screenVisibleWidth: CGFloat) -> CGFloat {
        let screenLimit = screenVisibleWidth.isFinite && screenVisibleWidth > 0 ? screenVisibleWidth * 0.4 : 560
        let maximum = max(minimumMenuWidth, floor(min(560, screenLimit)))
        let rows = measured.rows.map { rowTitleInset + $0.title + $0.accessories + rowTimeGap + measured.timeColumn + rowRightInset }
        let groups = measured.groups.map { 22 + $0.title + 12 + $0.count + 14 }
        let summary = 22 + measured.summaryTags.reduce(0, +) + CGFloat(max(0, measured.summaryTags.count - 1)) * 6 + 14
        let required = (rows + groups + [summary, measured.heading, measured.nativeItems]).filter { $0.isFinite && $0 >= 0 }.max() ?? 0
        return min(maximum, max(minimumMenuWidth, ceil(required)))
    }

    static func relativeTime(lastActivityAt: Double, timestamp: Double, now: Double) -> String {
        let activity = lastActivityAt.isFinite && lastActivityAt > 0 ? lastActivityAt : timestamp
        guard activity.isFinite, activity > 0, now.isFinite else { return "now" }
        let seconds = max(0, now - activity)
        if seconds < 60 { return "now" }
        if seconds < 3600 { return "\(Int(seconds / 60))m" }
        if seconds < 86400 { return "\(Int(seconds / 3600))h" }
        return "\(Int(seconds / 86400))d"
    }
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
        summaryTags(sessions).map(\.text).joined(separator: " · ")
    }

    static func summaryTags(_ sessions: [MenuSessionSnapshot]) -> [MenuSummaryTag] {
        let states = sessions.map { status(state: $0.state, unread: $0.unread).kind }
        let tags = [SessionRowStatus.Kind.running, .done, .needsAuth, .needsInput].compactMap { kind -> MenuSummaryTag? in
            let count = states.filter { $0 == kind }.count
            return count > 0 ? MenuSummaryTag(text: "\(count) \(kind.rawValue)", tone: SessionRowStatus(kind: kind).tone) : nil
        }
        return tags.isEmpty ? [MenuSummaryTag(text: "All idle", tone: .none)] : tags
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
