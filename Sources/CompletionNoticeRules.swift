import Foundation

struct UnreadCompletion: Codable, Equatable {
    let turnId: String
    let completedAt: Double
}

struct CompletionNoticeSession {
    let id: String
    let provider: String
    let cliSessionId: String
    let isCLI: Bool
    let name: String
    let state: String
    let turnId: String
    let completedAt: Double
    var hostSessionId: String = ""

    var claudeReadIdentity: String { hostSessionId.isEmpty ? cliSessionId : hostSessionId }
}

struct CompletionNoticeBanner: Equatable {
    let sessionId: String
    let provider: String
    let name: String
    let expiresAt: Double
    let additionalCount: Int

    var label: String {
        let title = name.count > 20 ? String(name.prefix(19)) + "…" : name
        return title + (additionalCount > 0 ? " +\(additionalCount)" : "")
    }

    var iconTone: SessionRowStatus.Tone { SessionMenuRules.status(state: "done", label: "", unread: true).tone }
}

struct CompletionNoticeState: Equatable {
    var unread: [String: UnreadCompletion] = [:]
    var banner: CompletionNoticeBanner?
}

struct CompletionReadContext {
    var claudeFocusedAt: [String: Double] = [:] // 桌面元数据的毫秒时间。
    var latestClaudeSessionId: String?
    var claudeIsFrontmost = false
    var codexReadIds: Set<String> = []
}

enum CompletionNoticeRules {
    static let unreadLifetime: Double = 3600
    static let bannerLifetime: Double = 8

    static func rekeySessions(_ aliases: [String: String], from state: CompletionNoticeState) -> CompletionNoticeState {
        var result = state
        result.unread = [:]
        for (id, unread) in state.unread.sorted(by: { $0.key < $1.key }) {
            let identity = aliases[id] ?? id
            if let existing = result.unread[identity], existing.completedAt >= unread.completedAt { continue }
            result.unread[identity] = unread
        }
        if let banner = state.banner, let identity = aliases[banner.sessionId] {
            result.banner = CompletionNoticeBanner(sessionId: identity, provider: banner.provider, name: banner.name,
                expiresAt: banner.expiresAt, additionalCount: banner.additionalCount)
        }
        return result
    }

    static func removingSessions(_ ids: Set<String>, from state: CompletionNoticeState) -> CompletionNoticeState {
        var result = state
        // 清理未读记录，不提前撤销已经显示且尚未到期的提示。
        result.unread = result.unread.filter { !ids.contains($0.key) }
        return result
    }

    static func update(_ previous: CompletionNoticeState, sessions: [CompletionNoticeSession],
                       newCompletionKeys: Set<String> = [], clickedId: String? = nil,
                       context: CompletionReadContext = CompletionReadContext(), now: Double) -> CompletionNoticeState {
        var result = previous
        if result.banner?.sessionId == clickedId, clickedId != nil { result.banner = nil }
        if let banner = result.banner, banner.expiresAt <= now { result.banner = nil }
        // 键由正常完成观察器提供；这里不能将 done 状态本身推断成新完成。
        let completed = sessions.filter {
            newCompletionKeys.contains(NotificationSoundRules.completionKey(sessionId: $0.id, turnId: $0.turnId)) &&
                $0.completedAt.isFinite && $0.completedAt > 0
        }.sorted { $0.completedAt == $1.completedAt ? $0.id < $1.id : $0.completedAt < $1.completedAt }
        for session in completed {
            let alreadyViewing = session.provider == "claude" && context.claudeIsFrontmost &&
                context.latestClaudeSessionId == session.claudeReadIdentity
            if !alreadyViewing {
                result.unread[session.id] = UnreadCompletion(turnId: session.turnId, completedAt: session.completedAt)
            }
            result.banner = CompletionNoticeBanner(sessionId: session.id, provider: session.provider,
                name: session.name, expiresAt: now + bannerLifetime,
                additionalCount: (result.banner.map { $0.additionalCount + 1 }) ?? 0)
        }
        let byId = Dictionary(uniqueKeysWithValues: sessions.map { ($0.id, $0) })
        result.unread = result.unread.filter { id, unread in
            guard id != clickedId, unread.completedAt.isFinite, unread.completedAt > 0,
                  now - unread.completedAt < unreadLifetime else { return false }
            guard let session = byId[id] else { return true }
            let newTurn = !session.turnId.isEmpty && session.turnId != unread.turnId
            if newTurn || ["thinking", "tool", "compacting", "subagent"].contains(session.state) { return false }
            if session.provider == "claude" {
                let focusedAt = context.claudeFocusedAt[session.claudeReadIdentity] ?? 0
                if focusedAt.isFinite && focusedAt / 1000 > unread.completedAt { return false }
            } else if !session.isCLI && context.codexReadIds.contains(session.cliSessionId) { return false }
            return true
        }
        return result
    }

    // 提示独立于未读和当前会话状态，仅点击该会话、到期或新的完成会改变它。
    static func visibleBanner(_ state: CompletionNoticeState, now: Double) -> CompletionNoticeBanner? {
        guard let banner = state.banner, banner.expiresAt > now else { return nil }
        return banner
    }
}
