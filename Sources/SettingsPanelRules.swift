import Foundation

struct SettingsOption: Equatable {
    let title: String
    let value: Double
}

enum SettingsChoiceValue: Equatable {
    case seconds(Double)
    case grouping(SessionMenuGrouping)
    case sorting(SessionMenuSort)
}

struct SettingsChoice: Equatable {
    let title: String
    let value: SettingsChoiceValue
}

enum SettingsPanelAction: String {
    case timer, sessionName, statusText, sounds, noticeDuration, shortcut, hideIdle, grouping, sorting, stateFolder, reset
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
    var grouping: SessionMenuGrouping = .project
    var sorting: SessionMenuSort = .prompt
}

enum SettingsPanelRules {
    static let width: CGFloat = 260
    static let choiceRowHeight: CGFloat = 24
    static let choicePadding: CGFloat = 4

    // 坐标来自翻转的 Settings 视图；先对齐选中行，再整体平移以避开面板边缘。
    static func choiceFrame(size: CGSize, selectedIndex: Int, anchor: CGRect, bounds: CGRect) -> CGRect {
        let inset: CGFloat = 8
        let selectedCenter = choicePadding + (CGFloat(selectedIndex) + 0.5) * choiceRowHeight
        return CGRect(x: max(bounds.minX + inset, min(anchor.maxX - size.width, bounds.maxX - inset - size.width)),
                      y: max(bounds.minY + inset, min(anchor.midY - selectedCenter, bounds.maxY - inset - size.height)),
                      width: size.width, height: size.height)
    }
    static let noticeOptions = zip(["10 sec", "30 sec", "1 min", "3 min", "5 min", "Never"],
                                  CompletionNoticeRules.durationOptions).map { SettingsOption(title: $0, value: $1) }
    static let idleOptions = [SettingsOption(title: "5 min", value: 300), SettingsOption(title: "15 min", value: 900),
        SettingsOption(title: "30 min", value: 1800), SettingsOption(title: "1 hour", value: 3600),
        SettingsOption(title: "12 hours", value: 43200), SettingsOption(title: "24 hours", value: 86400),
        SettingsOption(title: "7 days", value: SessionStateRules.sessionRetentionAfter)]

    static func choices(for action: SettingsPanelAction) -> [SettingsChoice] {
        switch action {
        case .noticeDuration: return noticeOptions.map { SettingsChoice(title: $0.title, value: .seconds($0.value)) }
        case .hideIdle: return idleOptions.map { SettingsChoice(title: $0.title, value: .seconds($0.value)) }
        case .grouping: return SessionMenuGrouping.allCases.map { SettingsChoice(title: $0.title, value: .grouping($0)) }
        case .sorting: return SessionMenuSort.allCases.map { SettingsChoice(title: $0.title, value: .sorting($0)) }
        default: return []
        }
    }

    static func selectedValue(for action: SettingsPanelAction, state: SettingsPanelState) -> SettingsChoiceValue? {
        switch action {
        case .noticeDuration: return .seconds(state.noticeDuration)
        case .hideIdle: return .seconds(state.hideIdle)
        case .grouping: return .grouping(state.grouping)
        case .sorting: return .sorting(state.sorting)
        default: return nil
        }
    }

    static func title(for action: SettingsPanelAction, state: SettingsPanelState) -> String {
        let choices = choices(for: action), selected = selectedValue(for: action, state: state)
        if let option = choices.first(where: { $0.value == selected }) { return option.title }
        if case let .seconds(seconds) = selected, seconds.isFinite, seconds > 0 { return String(format: "%g sec", seconds) }
        return choices.first?.title ?? ""
    }
}
