import Foundation

struct MenuSessionSnapshot {
    let id: String
    let project: String
    let state: String
    var unread = false
    var directory = ""
    var lastPromptAt: Double = 0
    var timestamp: Double = 0
    var lastActivityAt: Double = 0
}

enum SessionMenuGrouping: String, CaseIterable {
    case project, status, none
    var title: String { switch self { case .project: return "Project"; case .status: return "Status"; case .none: return "None" } }
}

enum SessionMenuSort: String, CaseIterable {
    case prompt, activity
    var title: String { self == .prompt ? "Recent input" : "Recent activity" }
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
    var background = false
    var text: String { background ? "Background" : kind.rawValue }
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
    // 原生菜单标题字段 x=14，加实际文本单元格的 2pt 内边距，文字原点为 16pt。
    static let contentInset: CGFloat = 16
    static let selectionInset: CGFloat = 5
    static let rowTitleInset = contentInset + 16 + 8
    static let rowTimeGap: CGFloat = 24
    static let rowRightInset: CGFloat = 12

    static func menuWidth(_ measured: MenuWidthMeasurements, screenVisibleWidth: CGFloat) -> CGFloat {
        let screenLimit = screenVisibleWidth.isFinite && screenVisibleWidth > 0 ? screenVisibleWidth * 0.4 : 560
        let maximum = max(minimumMenuWidth, floor(min(560, screenLimit)))
        let rows = measured.rows.map { rowTitleInset + $0.title + $0.accessories + rowTimeGap + measured.timeColumn + rowRightInset }
        let groups = measured.groups.map { contentInset + $0.title + 12 + $0.count + 14 }
        let summary = contentInset + measured.summaryTags.reduce(0, +) + CGFloat(max(0, measured.summaryTags.count - 1)) * 6 + 14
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

    static func sortTime(_ session: MenuSessionSnapshot, by sort: SessionMenuSort) -> Double {
        sort == .prompt ? promptTime(session.lastPromptAt, timestamp: session.timestamp)
            : promptTime(session.lastActivityAt, timestamp: session.timestamp)
    }

    static func sections(_ sessions: [MenuSessionSnapshot], grouping: SessionMenuGrouping = .project,
                         sort: SessionMenuSort = .prompt) -> [MenuSessionSection] {
        var result: [MenuSessionSection] = []
        let grouped = sessions.sorted {
            let a = sortTime($0, by: sort), b = sortTime($1, by: sort)
            return a == b ? $0.id < $1.id : a > b
        }
        if grouping == .none { return grouped.isEmpty ? [] : [MenuSessionSection(title: "", ids: grouped.map(\.id))] }
        if grouping == .status {
            let groups: [(String, [SessionRowStatus.Kind])] = [
                ("Needs You", [.needsAuth, .needsInput]), ("Running", [.running]), ("Done", [.done]), ("Other", [.idle]),
            ]
            return groups.compactMap { title, kinds in
                let ids = grouped.filter { kinds.contains(status(state: $0.state, unread: $0.unread).kind) }.map(\.id)
                return ids.isEmpty ? nil : MenuSessionSection(title: title, ids: ids)
            }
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

    // 已有行保留打开时的组和位置；新行追加到有共同成员的组，或追加一个新组。
    static func extendingOrder(_ previous: [MenuSessionSection], with current: [MenuSessionSection]) -> [MenuSessionSection] {
        var order = previous
        var known = Set(previous.flatMap(\.ids))
        for section in current {
            let added = section.ids.filter { !known.contains($0) }
            guard !added.isEmpty else { continue }
            if let index = order.firstIndex(where: { !Set($0.ids).isDisjoint(with: section.ids) }) {
                order[index] = MenuSessionSection(title: order[index].title, ids: order[index].ids + added)
            } else { order.append(MenuSessionSection(title: section.title, ids: added)) }
            known.formUnion(added)
        }
        return order
    }

    static func visibleSections(_ order: [MenuSessionSection], ids: Set<String>) -> [MenuSessionSection] {
        order.compactMap { section in
            let visible = section.ids.filter { ids.contains($0) }
            return visible.isEmpty ? nil : MenuSessionSection(title: section.title, ids: visible)
        }
    }

    static func status(state: String, unread: Bool = false) -> SessionRowStatus {
        switch state {
        case "background": return SessionRowStatus(kind: .running, background: true)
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
