import Foundation

struct StatusBarTitleParts {
    let sessionName: String
    let label: String
    let timer: String
    let iconOnly: Bool
}

struct StatusBarTitleGeometry {
    let itemWidth: Double
    let nameX: Double
    let nameWidth: Double
    let textX: Double
    let textWidth: Double
    let timerX: Double
    let timerWidth: Double
}

enum StatusBarTitleRules {
    static func truncatedName(_ name: String) -> String {
        name.count > 20 ? String(name.prefix(19)) + "…" : name
    }

    static func parts(name: String, hasVisibleSession: Bool, state: String, unread: Bool, timer: String,
                      showSessionName: Bool, showStatusText: Bool, showTimer: Bool) -> StatusBarTitleParts {
        let status = SessionMenuRules.status(state: state, unread: unread)
        let resting = [.idle, .done].contains(status.kind)
        let running = status.kind == .running
        let sessionName = showSessionName && hasVisibleSession && running ? truncatedName(name) : ""
        return StatusBarTitleParts(sessionName: sessionName, label: showStatusText && !resting ? status.text : "",
            timer: showTimer && !resting ? timer : "",
            iconOnly: sessionName.isEmpty && (resting || (!showStatusText && !showTimer)))
    }

    static func layout(nameWidth: Double, textWidth: Double, timerWidth: Double, iconInset: Double,
                       iconWidth: Double, iconTextGap: Double, textGap: Double, iconTimerGap: Double) -> StatusBarTitleGeometry {
        let iconRight = iconInset + iconWidth
        let nameX = iconRight + (nameWidth > 0 ? iconTextGap : 0)
        let nameRight = nameWidth > 0 ? nameX + nameWidth : iconRight
        let textX = nameRight + (textWidth > 0 ? (nameWidth > 0 ? textGap : iconTextGap) : 0)
        let textRight = textWidth > 0 ? textX + textWidth : nameRight
        let timerX = textRight + (timerWidth > 0 ? (nameWidth > 0 || textWidth > 0 ? textGap : iconTimerGap) : 0)
        let right = timerWidth > 0 ? timerX + timerWidth : textRight
        return StatusBarTitleGeometry(itemWidth: right + iconInset, nameX: nameX, nameWidth: nameWidth,
            textX: textX, textWidth: textWidth, timerX: timerX, timerWidth: timerWidth)
    }
}
