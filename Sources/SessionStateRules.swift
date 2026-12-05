import Foundation

struct SessionStateRuleInput {
    let state: String
    let startedAt: Double
    let ts: Double
    let isDesktop: Bool
    let codexRunning: Bool
    let hasLivePid: Bool
    let transcriptTerminalState: TranscriptTerminalState
    let now: Double
    var provider: String = "codex"
    var claudeRunning: Bool = false
}

enum SessionStateRules {
    static let staleAfter: TimeInterval = 15 * 60
    static let sessionRetentionAfter: TimeInterval = 7 * 24 * 60 * 60

    static func isIdleClaudeCompactionCandidate(_ object: [String: Any]) -> Bool {
        guard object["provider"] as? String == "claude",
              object["state"] as? String == "compacting",
              object["lastEvent"] as? String == "PreCompact",
              let prompt = object["lastPromptAt"] as? Double, prompt > 0,
              let timestamp = object["ts"] as? Double, timestamp > prompt,
              let record = object["taskRecord"] as? [String: Any],
              record["state"] as? String == "running",
              record["startedAt"] as? Double == timestamp,
              let facts = object["statusFacts"] as? [String: Any],
              let main = facts["main"] as? [String: Any],
              main["state"] as? String == "compacting",
              main["startedAt"] as? Double == timestamp,
              let turn = main["turnId"] as? String, !turn.isEmpty,
              record["turnId"] as? String == turn else { return false }
        for key in ["runningMainTools", "pendingUserInputs"] {
            if let work = facts[key] as? [String: Any], !work.isEmpty { return false }
        }
        if let children = facts["subagents"] as? [String: [String: Any]],
           children.values.contains(where: { $0["state"] as? String != "done" }) { return false }
        return true
    }

    static func shouldRestoreMainPresentation(
        activity: String,
        activeSubagentKey: String,
        transcriptSubagentKey: String,
        subagentTerminalState: TranscriptTerminalState
    ) -> Bool {
        guard activity == "subagent",
              !activeSubagentKey.isEmpty,
              activeSubagentKey == transcriptSubagentKey else { return false }
        return subagentTerminalState == .completed || subagentTerminalState == .interrupted
    }

    static func shouldPresentV2Subagent(
        activity: String,
        state: String,
        hasActiveV2Subagent: Bool
    ) -> Bool {
        guard hasActiveV2Subagent, activity != "subagent" else { return false }
        return state == "thinking"
    }

    static func effectiveState(_ input: SessionStateRuleInput) -> String {
        let state = input.state

        if ["thinking", "tool", "compacting", "permission", "needs_input", "waiting", "background"].contains(state) {
            switch input.transcriptTerminalState {
            case .completed:
                return "done"
            case .interrupted:
                return "idle"
            case .none:
                break
            }
        }

        if input.isDesktop, !desktopHostRunning(
            provider: input.provider, codexRunning: input.codexRunning, claudeRunning: input.claudeRunning
        ) {
            return "idle"
        }
        if input.isDesktop, ["thinking", "tool", "compacting"].contains(state), input.ts > 0 {
            let age = input.now - input.ts
            if age > staleAfter {
                return "waiting"
            }
        }
        if ["thinking", "tool", "compacting", "permission", "needs_input", "waiting"].contains(state),
           !input.isDesktop,
           !input.hasLivePid,
           input.ts > 0 {
            let age = input.now - input.ts
            if age > staleAfter {
                return "idle"
            }
        }

        return state
    }

    static func presentationPriority(for state: String) -> Int {
        switch state {
        case "permission":
            return 3
        case "needs_input":
            return 2
        case "thinking", "tool", "compacting", "background":
            return 1
        default:
            return 0
        }
    }

    static func desktopHostRunning(provider: String, codexRunning: Bool, claudeRunning: Bool) -> Bool {
        provider == "claude" ? claudeRunning : codexRunning
    }

    static func isClaudeDesktopApplication(bundleIdentifier: String) -> Bool {
        bundleIdentifier == "com.anthropic.claudefordesktop"
    }

    static func shouldKeepRunning(codexRunning: Bool, claudeRunning: Bool, hasLiveSession: Bool,
                                  hasSessionShortcut: Bool = false) -> Bool {
        codexRunning || claudeRunning || hasLiveSession || hasSessionShortcut
    }


    static func isDesktopHostCommand(_ command: String) -> Bool {
        command.contains("/Applications/Codex.app/") ||
            command.contains("/Applications/ChatGPT.app/") ||
            command.contains("Codex.app/Contents/Resources/codex") ||
            command.contains("ChatGPT.app/Contents/Resources/codex")
    }

    static func isCodexDesktopApplication(
        bundleIdentifier: String,
        bundlePath: String,
        localizedName: String
    ) -> Bool {
        if bundleIdentifier == "com.openai.codex" {
            return true
        }
        let appName = URL(fileURLWithPath: bundlePath).lastPathComponent
        if appName == "Codex.app" || appName == "ChatGPT.app" {
            return true
        }
        return localizedName == "Codex" || localizedName == "ChatGPT"
    }

    static func shouldRemoveSession(
        ts: Double,
        now: Double,
        retentionAfter: TimeInterval = sessionRetentionAfter
    ) -> Bool {
        retentionAfter > 0 && ts > 0 && now - ts > retentionAfter
    }

    static func shouldHideSession(
        effectiveState: String,
        lastActivityAt: Double,
        now: Double,
        visibilityAfter: TimeInterval
    ) -> Bool {
        let isResting = ["idle", "done", "waiting"].contains(effectiveState)
        guard isResting else { return false }
        guard lastActivityAt.isFinite, lastActivityAt > 0 else { return true }
        return visibilityAfter > 0 && now - lastActivityAt > visibilityAfter
    }

    static func activityTimestamp(in object: [String: Any]) -> Double {
        func positive(_ key: String) -> Double {
            guard let value = (object[key] as? NSNumber)?.doubleValue, value.isFinite, value > 0 else { return 0 }
            return value
        }
        if positive("lastActivityAt") > 0 { return positive("lastActivityAt") }
        if positive("lastPromptAt") > 0 { return positive("lastPromptAt") }
        let openingOnly: Bool
        if let event = object["lastEvent"] as? String, !event.isEmpty {
            openingOnly = event == "SessionStart" && object["started"] as? Bool != true
        } else {
            openingOnly = object["state"] as? String == "idle" && object["started"] as? Bool == false &&
                (object["turnId"] as? String ?? "").isEmpty && object["statusFacts"] as? [String: Any] == nil && positive("startedAt") == 0
        }
        if object["lastActivityAt"] != nil || openingOnly { return 0 }
        return positive("ts")
    }

    static func activityTimestamp(previous: Double, terminal: TranscriptTurnSnapshot) -> Double {
        guard [.completed, .interrupted].contains(terminal.state), terminal.timestamp.isFinite else { return previous }
        return max(previous, terminal.timestamp)
    }

    static func shouldReadTerminalActivity(state: String, effectiveState: String) -> Bool {
        ["idle", "done"].contains(effectiveState) &&
            ["thinking", "tool", "compacting", "permission", "needs_input", "waiting"].contains(state)
    }
}
