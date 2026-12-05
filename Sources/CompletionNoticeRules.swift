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
    var attentionState: String = ""
    var timestamp: Double = 0
    var isAvailable = true
    var suppressCompletion = false

    var claudeReadIdentity: String { hostSessionId.isEmpty ? cliSessionId : hostSessionId }
}

struct CompletionNoticeBanner: Equatable {
    let sessionId: String
    let provider: String
    let name: String
    let expiresAt: Double
    let additionalCount: Int
    var kind = "done"
    var completionTurnId = ""
    var retimedFromNever = false

    var label: String {
        let title = StatusBarTitleRules.truncatedName(name)
        let action = SessionMenuRules.needsYou(kind) ? " · " + displayStatus.text : ""
        return title + action + (additionalCount > 0 ? " +\(additionalCount)" : "")
    }

    var displayStatus: SessionRowStatus { SessionMenuRules.status(state: kind, unread: true) }
    var iconTone: SessionRowStatus.Tone { displayStatus.tone }
}

struct AttentionNotice: Equatable {
    let sessionId: String
    let provider: String
    let name: String
    let kind: String
    let startedAt: Double
}

struct CompletionNoticeState: Equatable {
    var unread: [String: UnreadCompletion] = [:]
    var banner: CompletionNoticeBanner?
    var attention: [String: AttentionNotice] = [:]
    var advancePending = false
}

struct CompletionReadContext {
    var claudeFocusedAt: [String: Double] = [:] // 桌面元数据的毫秒时间。
    var latestClaudeSessionId: String?
    var claudeIsFrontmost = false
    var codexReadIds: Set<String> = []
}

enum CompletionNoticeRules {
    static let unreadLifetime: Double = 3600
    static let bannerLifetime: Double = 60
    static let neverDuration: Double = -1
    static let durationOptions: [Double] = [10, 30, 60, 180, 300, neverDuration]

    static func duration(_ value: Double) -> Double { durationOptions.contains(value) ? value : bannerLifetime }

    static func durationTitle(_ value: Double) -> String {
        let seconds = duration(value)
        if seconds == neverDuration { return "Never" }
        return seconds < 60 ? "\(Int(seconds)) seconds" : "\(Int(seconds / 60)) minute\(seconds == 60 ? "" : "s")"
    }

    static func deadline(duration: Double, now: Double) -> Double {
        self.duration(duration) == neverDuration ? .infinity : now + self.duration(duration)
    }

    static func changingDuration(_ state: CompletionNoticeState, to value: Double, now: Double) -> CompletionNoticeState {
        var result = state
        guard let banner = state.banner, banner.expiresAt > now else {
            result.banner = nil
            return result
        }
        result.banner = CompletionNoticeBanner(sessionId: banner.sessionId, provider: banner.provider, name: banner.name,
            expiresAt: deadline(duration: value, now: now), additionalCount: banner.additionalCount,
            kind: banner.kind, completionTurnId: banner.completionTurnId,
            retimedFromNever: duration(value) != neverDuration && (banner.expiresAt.isInfinite || banner.retimedFromNever))
        return result
    }

    static func unreadIds(_ state: CompletionNoticeState) -> [String] {
        state.unread.keys.sorted {
            let a = state.unread[$0]!.completedAt, b = state.unread[$1]!.completedAt
            return a == b ? $0 < $1 : a < b
        }
    }

    static func shortcutSession(_ state: CompletionNoticeState, availableIds: Set<String>, now: Double) -> String? {
        if let banner = visibleBanner(state, now: now), availableIds.contains(banner.sessionId) { return banner.sessionId }
        return unreadIds(state).first { availableIds.contains($0) }
    }

    static func clickedSession(_ state: CompletionNoticeState, isRightClick: Bool, optionPressed: Bool,
                               availableIds: Set<String>, now: Double) -> String? {
        guard !isRightClick, !optionPressed, let banner = visibleBanner(state, now: now),
              availableIds.contains(banner.sessionId) else { return nil }
        return banner.sessionId
    }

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
                expiresAt: banner.expiresAt, additionalCount: banner.additionalCount, kind: banner.kind,
                completionTurnId: banner.completionTurnId, retimedFromNever: banner.retimedFromNever)
        }
        result.attention = [:]
        for request in state.attention.values {
            let id = aliases[request.sessionId] ?? request.sessionId
            if let old = result.attention[id], old.startedAt <= request.startedAt { continue }
            result.attention[id] = AttentionNotice(sessionId: id, provider: request.provider, name: request.name,
                kind: request.kind, startedAt: request.startedAt)
        }
        return result
    }

    static func removingSessions(_ ids: Set<String>, from state: CompletionNoticeState) -> CompletionNoticeState {
        var result = state
        result.unread = result.unread.filter { !ids.contains($0.key) }
        result.attention = result.attention.filter { !ids.contains($0.key) }
        if let banner = result.banner, ids.contains(banner.sessionId) {
            result.banner = nil
            result.advancePending = true
        }
        return result
    }

    static func update(_ previous: CompletionNoticeState, sessions: [CompletionNoticeSession],
                       newCompletionKeys: Set<String> = [], clickedId: String? = nil,
                       context: CompletionReadContext = CompletionReadContext(), now: Double,
                       duration: Double = bannerLifetime) -> CompletionNoticeState {
        var result = previous
        let never = self.duration(duration) == neverDuration
        var advance = result.advancePending || (clickedId.map { result.unread[$0] != nil } ?? false)
        result.advancePending = false
        let available = sessions.filter(\.isAvailable)
        let byId = Dictionary(uniqueKeysWithValues: available.map { ($0.id, $0) })
        result.attention = [:]
        for session in available where SessionMenuRules.needsYou(session.attentionState) {
            let old = previous.attention[session.id]
            let startedAt = old?.kind == session.attentionState ? old!.startedAt :
                (session.timestamp.isFinite && session.timestamp > 0 ? min(now, session.timestamp) : now)
            result.attention[session.id] = AttentionNotice(sessionId: session.id, provider: session.provider,
                name: session.name, kind: session.attentionState, startedAt: startedAt)
        }
        // 键由正常完成观察器提供；这里不能将 done 状态本身推断成新完成。
        let completed = available.filter {
            !$0.suppressCompletion &&
                newCompletionKeys.contains(NotificationSoundRules.completionKey(sessionId: $0.id, turnId: $0.turnId)) &&
                $0.completedAt.isFinite && $0.completedAt > 0
        }.sorted { $0.completedAt == $1.completedAt ? $0.id < $1.id : $0.completedAt < $1.completedAt }
        for session in completed {
            let alreadyViewing = session.provider == "claude" && context.claudeIsFrontmost &&
                context.latestClaudeSessionId == session.claudeReadIdentity
            if !alreadyViewing {
                result.unread[session.id] = UnreadCompletion(turnId: session.turnId, completedAt: session.completedAt)
            }
        }
        result.unread = result.unread.filter { id, unread in
            // 从 Never 切回有限时长时，当前项先获得完整的新时长；其余项恢复原清理规则。
            let retimedCurrent = previous.banner?.sessionId == id && previous.banner?.retimedFromNever == true
            guard id != clickedId, unread.completedAt.isFinite, unread.completedAt > 0,
                  never || retimedCurrent || now - unread.completedAt < unreadLifetime else { return false }
            guard let session = byId[id] else { return false }
            guard !session.suppressCompletion else { return false }
            let newTurn = !session.turnId.isEmpty && session.turnId != unread.turnId
            if newTurn || ["thinking", "tool", "compacting", "subagent", "background"].contains(session.state) { return false }
            if session.provider == "claude" {
                let focusedAt = context.claudeFocusedAt[session.claudeReadIdentity] ?? 0
                if focusedAt.isFinite && focusedAt / 1000 > unread.completedAt { return false }
            } else if !session.isCLI && context.codexReadIds.contains(session.cliSessionId) { return false }
            return true
        }
        if let banner = result.banner {
            let session = byId[banner.sessionId]
            let running = session.map { ["thinking", "tool", "compacting", "subagent", "background"].contains($0.state) } ?? false
            let newTurn = session.map { !banner.completionTurnId.isEmpty && !$0.turnId.isEmpty && $0.turnId != banner.completionTurnId } ?? false
            let suppressed = session.map { $0.suppressCompletion && $0.turnId == banner.completionTurnId } ?? false
            let leftQueue = result.unread[banner.sessionId] == nil && (never || (!running && !newTurn))
            if banner.sessionId == clickedId || session == nil || suppressed || leftQueue {
                result.banner = nil; advance = true
            } else if banner.expiresAt <= now {
                result.banner = nil
                // 到期停止展示，不自动轮换；未读队列供快捷键继续访问。
                advance = false
            }
        }
        if result.banner == nil && (advance || !completed.isEmpty || never),
           let id = unreadIds(result).first, let session = byId[id] {
            result.banner = CompletionNoticeBanner(sessionId: id, provider: session.provider, name: session.name,
                expiresAt: deadline(duration: duration, now: now), additionalCount: 0, completionTurnId: result.unread[id]?.turnId ?? "")
        }
        if let banner = result.banner {
            let count = result.unread.keys.filter { $0 != banner.sessionId }.count
            result.banner = CompletionNoticeBanner(sessionId: banner.sessionId, provider: banner.provider,
                name: banner.name, expiresAt: banner.expiresAt, additionalCount: count, completionTurnId: banner.completionTurnId,
                retimedFromNever: banner.retimedFromNever)
        }
        return result
    }

    static func visibleBanner(_ state: CompletionNoticeState, now: Double) -> CompletionNoticeBanner? {
        if let first = state.attention.values.sorted(by: { $0.startedAt == $1.startedAt ? $0.sessionId < $1.sessionId : $0.startedAt < $1.startedAt }).first {
            return CompletionNoticeBanner(sessionId: first.sessionId, provider: first.provider, name: first.name,
                expiresAt: .infinity, additionalCount: state.attention.count - 1, kind: first.kind)
        }
        guard let banner = state.banner, banner.expiresAt > now else { return nil }
        return banner
    }
}
