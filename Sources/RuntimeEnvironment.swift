import Foundation
import Darwin

enum RuntimeEnvironment {
    static func inheritedAgentVariableNames(in environment: [String: String]) -> [String] {
        environment.keys.filter {
            $0 == "CLAUDECODE" || $0.hasPrefix("CLAUDE_CODE_") || $0.hasPrefix("CODEX_COMPANION_")
        }
    }

    static func clearInheritedAgentEnvironment() {
        for name in inheritedAgentVariableNames(in: ProcessInfo.processInfo.environment) {
            unsetenv(name)
        }
    }

    static func value(_ name: String, environment: [String: String] = ProcessInfo.processInfo.environment) -> String? {
        environment["AGENT_STATUSBAR_" + name] ?? environment["CODEX_STATUSBAR_" + name]
    }

    static func dataRoot(home: String = NSHomeDirectory(), environment: [String: String] = ProcessInfo.processInfo.environment) -> String {
        value("DIR", environment: environment) ?? (home as NSString).appendingPathComponent(".agent-status-bar")
    }
}
