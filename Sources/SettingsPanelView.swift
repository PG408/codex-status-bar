import AppKit

// NSMenu 窗口不是 key window；直接绘制强调色，避免原生开关被绘为灰色。
final class MenuAccentSwitch: NSButton {
    override var allowsVibrancy: Bool { false }
    override init(frame: NSRect) {
        super.init(frame: frame)
        setButtonType(.switch)
        title = ""
        isBordered = false
        setAccessibilityRole(.checkBox)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func draw(_ dirtyRect: NSRect) {
        let track = bounds.insetBy(dx: 1, dy: 3)
        let enabled = state == .on
        let color = enabled ? NSColor.controlAccentColor : NSColor.systemGray.withAlphaComponent(0.35)
        color.usingColorSpace(.sRGB)!.setFill()
        NSBezierPath(roundedRect: track, xRadius: track.height / 2, yRadius: track.height / 2).fill()
        let diameter = track.height - 4
        let knob = NSRect(x: enabled ? track.maxX - diameter - 2 : track.minX + 2,
                          y: track.minY + 2, width: diameter, height: diameter)
        NSColor.white.setFill()
        NSBezierPath(ovalIn: knob).fill()
    }
}

final class MenuFooterButton: NSButton {
    override var isFlipped: Bool { false }
    override var intrinsicContentSize: NSSize {
        NSSize(width: CompactMenuText.width(title, font: font!), height: 20)
    }
    override func draw(_ dirtyRect: NSRect) {
        CompactMenuText.draw(title, font: font!, color: contentTintColor ?? .secondaryLabelColor, alignment: .left, bounds: bounds)
    }
}

final class MenuFooterSeparator: NSView {
    override func draw(_ dirtyRect: NSRect) {
        NSColor.secondaryLabelColor.setFill()
        NSBezierPath(ovalIn: NSRect(x: bounds.midX - 0.75, y: bounds.midY - 0.75, width: 1.5, height: 1.5)).fill()
    }
}

final class SettingsPanelView: NSView {
    var onAction: ((SettingsPanelAction) -> Void)?
    private(set) var switches: [SettingsPanelAction: MenuAccentSwitch] = [:]
    private(set) var buttons: [SettingsPanelAction: NSButton] = [:]
    private let versionField = CompactMenuTextField(labelWithString: "")
    private let footerSeparators = [MenuFooterSeparator(), MenuFooterSeparator()]
    private var footerY: CGFloat = 0
    override var isFlipped: Bool { true }

    init(state: SettingsPanelState) {
        super.init(frame: NSRect(x: 0, y: 0, width: SettingsPanelRules.width, height: 320))
        var y: CGFloat = 10
        func heading(_ title: String) {
            let field = NSTextField(labelWithString: title)
            field.font = .systemFont(ofSize: 10.5, weight: .medium)
            field.textColor = .secondaryLabelColor
            field.frame = NSRect(x: 14, y: y, width: 232, height: 16)
            addSubview(field); y += 18
        }
        func row(_ title: String, _ action: SettingsPanelAction, toggle: Bool = false) {
            let label = NSTextField(labelWithString: title)
            label.font = .systemFont(ofSize: 12)
            label.frame = NSRect(x: 14, y: y + 5, width: 115, height: 18)
            addSubview(label)
            if toggle {
                let control = MenuAccentSwitch(frame: NSRect(x: 210, y: y + 3, width: 36, height: 22))
                control.controlSize = .small
                control.identifier = NSUserInterfaceItemIdentifier(action.rawValue)
                control.setAccessibilityLabel(title)
                control.target = self; control.action = #selector(changed(_:))
                switches[action] = control; addSubview(control)
            } else {
                let button = makeButton(action)
                button.frame = NSRect(x: 126, y: y + 2, width: 120, height: 24)
                button.alignment = .right
                button.setAccessibilityLabel(title)
                buttons[action] = button; addSubview(button)
            }
            y += 28
        }
        heading("Menu bar")
        row("Timer", .timer, toggle: true)
        row("Session name", .sessionName, toggle: true)
        row("Status text", .statusText, toggle: true)
        y += 8; heading("Notices")
        row("Sounds", .sounds, toggle: true)
        row("Show for", .noticeDuration)
        row("Shortcut", .shortcut)
        y += 8; heading("List")
        row("Hide idle after", .hideIdle)
        y += 12
        versionField.font = .systemFont(ofSize: 10)
        versionField.textColor = .secondaryLabelColor
        footerY = y
        addSubview(versionField)
        for (action, title) in [(SettingsPanelAction.stateFolder, "State folder"), (.reset, "Reset")] {
            let button = MenuFooterButton(title: title, target: self, action: #selector(changed(_:)))
            button.identifier = NSUserInterfaceItemIdentifier(action.rawValue)
            button.isBordered = false
            button.contentTintColor = .secondaryLabelColor
            button.title = title; button.font = .systemFont(ofSize: 10)
            buttons[action] = button; addSubview(button)
        }
        footerSeparators.forEach(addSubview)
        configure(state)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private func makeButton(_ action: SettingsPanelAction) -> NSButton {
        let button = NSButton(title: "", target: self, action: #selector(changed(_:)))
        button.identifier = NSUserInterfaceItemIdentifier(action.rawValue)
        button.isBordered = false
        button.controlSize = .small
        button.font = .systemFont(ofSize: 11.5)
        button.contentTintColor = .secondaryLabelColor
        return button
    }

    func configure(_ state: SettingsPanelState) {
        for (action, enabled) in [(SettingsPanelAction.timer, state.timer), (.sessionName, state.sessionName),
                                  (.statusText, state.statusText), (.sounds, state.sounds)] {
            switches[action]?.state = enabled ? .on : .off
        }
        buttons[.noticeDuration]?.title = SettingsPanelRules.title(for: state.noticeDuration, options: SettingsPanelRules.noticeOptions) + " ↻"
        buttons[.noticeDuration]?.toolTip = CompletionNoticeRules.durationTitle(state.noticeDuration) + ". Click to cycle to the next duration."
        buttons[.hideIdle]?.title = SettingsPanelRules.title(for: state.hideIdle, options: SettingsPanelRules.idleOptions) + " ↻"
        buttons[.hideIdle]?.toolTip = "Click to cycle to the next idle timeout."
        buttons[.shortcut]?.title = state.shortcutAvailable ? state.shortcut : "Unavailable"
        buttons[.shortcut]?.contentTintColor = state.shortcutAvailable ? .secondaryLabelColor : .systemRed
        buttons[.shortcut]?.toolTip = state.shortcut + (state.shortcutAvailable ? ". Record or clear shortcut." : ". Already in use. Record or clear shortcut.")
        versionField.stringValue = state.version
        versionField.toolTip = state.version
        layoutFooter()
    }

    private func layoutFooter() {
        let views: [NSView] = [versionField, footerSeparators[0], buttons[.stateFolder]!, footerSeparators[1], buttons[.reset]!]
        var x: CGFloat = 14
        for view in views {
            let width = view is MenuFooterSeparator ? 1.5 : view.intrinsicContentSize.width
            view.frame = NSRect(x: x, y: footerY, width: width, height: 20)
            x += width + 8
        }
    }

    @objc private func changed(_ sender: NSControl) {
        guard let raw = sender.identifier?.rawValue, let action = SettingsPanelAction(rawValue: raw) else { return }
        onAction?(action)
    }
}
