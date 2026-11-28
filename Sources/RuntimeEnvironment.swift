import Foundation

enum RuntimeEnvironment {
    static func value(_ name: String, environment: [String: String] = ProcessInfo.processInfo.environment) -> String? {
        environment["AGENT_STATUSBAR_" + name] ?? environment["CODEX_STATUSBAR_" + name]
    }

    static func dataRoot(home: String = NSHomeDirectory(), environment: [String: String] = ProcessInfo.processInfo.environment) -> String {
        value("DIR", environment: environment) ?? (home as NSString).appendingPathComponent(".agent-status-bar")
    }
}
