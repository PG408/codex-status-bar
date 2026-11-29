import Foundation

struct SettingsOption: Equatable {
    let title: String
    let value: Double
}

enum SettingsPanelAction: String {
    case timer, sessionName, statusText, sounds, noticeDuration, shortcut, hideIdle, stateFolder, reset
}

struct SettingsPanelState {
    var timer = true
    var sessionName = false
    var statusText = true
    var sounds = true
    var noticeDuration = CompletionNoticeRules.bannerLifetime
    var hideIdle: Double = 1800
    var shortcut = "Off"
    var shortcutAvailable = true
    var version = ""
}

enum SettingsPanelRules {
    static let width: CGFloat = 260
    static let noticeOptions = zip(["10 sec", "30 sec", "1 min", "3 min", "5 min", "Never"],
                                  CompletionNoticeRules.durationOptions).map { SettingsOption(title: $0, value: $1) }
    static let idleOptions = [SettingsOption(title: "5 min", value: 300), SettingsOption(title: "15 min", value: 900),
        SettingsOption(title: "30 min", value: 1800), SettingsOption(title: "1 hour", value: 3600),
        SettingsOption(title: "12 hours", value: 43200), SettingsOption(title: "24 hours", value: 86400),
        SettingsOption(title: "7 days", value: SessionStateRules.sessionRetentionAfter)]

    static func title(for value: Double, options: [SettingsOption]) -> String {
        if let option = options.first(where: { $0.value == value }) { return option.title }
        return value.isFinite && value > 0 ? String(format: "%g sec", value) : options[0].title
    }

    static func next(_ value: Double, options: [SettingsOption]) -> Double {
        guard let index = options.firstIndex(where: { $0.value == value }) else { return options[0].value }
        return options[(index + 1) % options.count].value
    }
}
