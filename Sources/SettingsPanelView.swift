import AppKit
import CoreText

final class SettingsValueButton: NSButton {
    let indicator = NSImageView()
    override var isFlipped: Bool { false }
    override var allowsVibrancy: Bool { false }
    override var acceptsFirstResponder: Bool { true }
    override init(frame: NSRect) {
        super.init(frame: frame)
        indicator.image = NSImage(systemSymbolName: "chevron.up.chevron.down", accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 9.5, weight: .medium))
        indicator.contentTintColor = .secondaryLabelColor
        indicator.imageScaling = .scaleProportionallyUpOrDown
        indicator.setAccessibilityElement(false)
        addSubview(indicator)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }
    var valueTextBounds: NSRect { NSRect(x: 0, y: 0, width: bounds.width-16, height: bounds.height) }
    var valueInkCenterY: CGFloat {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: title, attributes: [.font: font!]))
        return CompactMenuText.baseline(font: font!, bounds: valueTextBounds) + CTLineGetBoundsWithOptions(line, .useGlyphPathBounds).midY
    }
    override func layout() {
        super.layout()
        indicator.frame = NSRect(x: bounds.maxX-10, y: valueInkCenterY-5, width: 10, height: 10)
    }
    override func draw(_ dirtyRect: NSRect) {
        CompactMenuText.draw(title, font: font!, color: .secondaryLabelColor, alignment: .right, bounds: valueTextBounds)
    }
    override func accessibilityPerformPress() -> Bool {
        guard isEnabled else { return false }
        performClick(nil)
        return true
    }
    override func keyDown(with event: NSEvent) {
        if [36, 49, 125, 126].contains(event.keyCode) { performClick(nil) }
        else { super.keyDown(with: event) }
    }
}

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
    var onSelection: ((SettingsPanelAction, SettingsChoiceValue) -> Void)?
    private(set) var choicePanel: SettingsChoicePanel?
    private var state = SettingsPanelState()
    private var choiceButton: NSButton?
    private(set) var switches: [SettingsPanelAction: MenuAccentSwitch] = [:]
    private(set) var buttons: [SettingsPanelAction: NSButton] = [:]
    private let versionField = CompactMenuTextField(labelWithString: "")
    private let footerSeparators = [MenuFooterSeparator(), MenuFooterSeparator()]
    private var footerY: CGFloat = 0
    override var isFlipped: Bool { true }

    init(state: SettingsPanelState) {
        super.init(frame: NSRect(x: 0, y: 0, width: SettingsPanelRules.width, height: 320))
        var y: CGFloat = 10
        let labelX = SessionMenuRules.contentInset - MenuTypography.textFieldInset
        func heading(_ title: String) {
            let field = NSTextField(labelWithString: title)
            field.font = .systemFont(ofSize: 10.5, weight: .medium)
            field.textColor = .secondaryLabelColor
            field.frame = NSRect(x: labelX, y: y, width: 246-labelX, height: 16)
            addSubview(field); y += 18
        }
        func row(_ title: String, _ action: SettingsPanelAction, toggle: Bool = false) {
            let label = NSTextField(labelWithString: title)
            label.font = .systemFont(ofSize: 12)
            label.frame = NSRect(x: labelX, y: y + 5, width: 115, height: 18)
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
        row("Group by", .grouping)
        row("Sort by", .sorting)
        y += 12
        versionField.font = .systemFont(ofSize: 10)
        versionField.textColor = .secondaryLabelColor
        footerY = y
        frame.size.height = footerY + 32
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
        let button: NSButton = SettingsPanelRules.choices(for: action).isEmpty
            ? NSButton(title: "", target: self, action: #selector(changed(_:)))
            : SettingsValueButton(title: "", target: self, action: #selector(changed(_:)))
        button.identifier = NSUserInterfaceItemIdentifier(action.rawValue)
        button.isBordered = false
        button.controlSize = .small
        button.font = .systemFont(ofSize: 11.5)
        button.contentTintColor = .secondaryLabelColor
        return button
    }

    func configure(_ state: SettingsPanelState) {
        self.state = state
        for (action, enabled) in [(SettingsPanelAction.timer, state.timer), (.sessionName, state.sessionName),
                                  (.statusText, state.statusText), (.sounds, state.sounds)] {
            switches[action]?.state = enabled ? .on : .off
        }
        for action in [SettingsPanelAction.noticeDuration, .hideIdle, .grouping, .sorting] {
            let title = SettingsPanelRules.title(for: action, state: state)
            buttons[action]?.title = title
            buttons[action]?.needsLayout = true
            buttons[action]?.setAccessibilityRole(.popUpButton)
            buttons[action]?.setAccessibilityValue(title)
            buttons[action]?.setAccessibilityExpanded(false)
            buttons[action]?.toolTip = "Choose an option." + ([.grouping, .sorting].contains(action) ? " Applies when the menu next opens." : "")
        }
        buttons[.shortcut]?.title = state.shortcutAvailable ? state.shortcut : "Unavailable"
        buttons[.shortcut]?.contentTintColor = state.shortcutAvailable ? .secondaryLabelColor : .systemRed
        buttons[.shortcut]?.toolTip = state.shortcut + (state.shortcutAvailable ? ". Record or clear shortcut." : ". Already in use. Record or clear shortcut.")
        versionField.stringValue = state.version
        versionField.toolTip = state.version
        layoutFooter()
    }

    private func layoutFooter() {
        let views: [NSView] = [versionField, footerSeparators[0], buttons[.stateFolder]!, footerSeparators[1], buttons[.reset]!]
        var x = SessionMenuRules.contentInset - CompactMenuText.horizontalInset
        for view in views {
            let width = view is MenuFooterSeparator ? 1.5 : view.intrinsicContentSize.width
            view.frame = NSRect(x: x, y: footerY, width: width, height: 20)
            x += width + 8
        }
    }

    @objc private func changed(_ sender: NSControl) {
        guard let raw = sender.identifier?.rawValue, let action = SettingsPanelAction(rawValue: raw) else { return }
        if let button = sender as? NSButton, !SettingsPanelRules.choices(for: action).isEmpty {
            presentChoices(action, from: button)
            return
        }
        onAction?(action)
    }

    func dismissChoices() {
        choicePanel?.removeFromSuperview(); choicePanel = nil
        choiceButton?.setAccessibilityExpanded(false)
        if let choiceButton { window?.makeFirstResponder(choiceButton) }
        choiceButton = nil
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if newWindow == nil { dismissChoices() }
        super.viewWillMove(toWindow: newWindow)
    }

    private func presentChoices(_ action: SettingsPanelAction, from button: NSButton) {
        dismissChoices()
        let panel = SettingsChoicePanel(choices: SettingsPanelRules.choices(for: action),
            selected: SettingsPanelRules.selectedValue(for: action, state: state))
        panel.setAccessibilityLabel(button.accessibilityLabel())
        panel.frame = SettingsPanelRules.choiceFrame(size: panel.frame.size, selectedIndex: panel.focusedIndex,
            anchor: button.frame, bounds: bounds)
        panel.onSelection = { [weak self] value in
            guard let self else { return }
            self.dismissChoices()
            self.onSelection?(action, value)
        }
        choicePanel = panel; choiceButton = button
        button.setAccessibilityExpanded(true)
        addSubview(panel, positioned: .above, relativeTo: nil)
        window?.makeFirstResponder(panel)
        NSAccessibility.post(element: panel, notification: .layoutChanged)
        trackChoices(panel)
        dismissChoices()
    }

    private func trackChoices(_ panel: SettingsChoicePanel) {
        var mousePressed = false
        while (choicePanel != nil || mousePressed), window?.isVisible == true {
            guard let event = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(0.1),
                inMode: .eventTracking, dequeue: true) else { continue }
            if event.type == .keyDown {
                switch event.keyCode {
                case 53, 48: dismissChoices(); mousePressed = false
                case 125: panel.focus(panel.focusedIndex+1)
                case 126: panel.focus(panel.focusedIndex-1)
                case 36, 76, 49: panel.selectFocused(); mousePressed = false
                default:
                    if event.modifierFlags.contains(.command) {
                        dismissChoices(); NSApp.postEvent(event, atStart: true)
                    } else if let text = event.charactersIgnoringModifiers?.lowercased(), !text.isEmpty,
                              let index = panel.choices.firstIndex(where: { $0.title.lowercased().hasPrefix(text) }) { panel.focus(index) }
                }
            } else if [.leftMouseDown, .leftMouseUp, .mouseMoved, .leftMouseDragged].contains(event.type) {
                let insideWindow = event.window === window
                let point = panel.convert(event.locationInWindow, from: nil)
                let index = insideWindow ? panel.index(at: point) : nil
                if event.type == .leftMouseDown {
                    if index != nil { mousePressed = true }
                    else {
                        dismissChoices()
                        if insideWindow { mousePressed = true }
                        else { NSApp.postEvent(event, atStart: true) }
                    }
                } else if event.type == .leftMouseUp {
                    if mousePressed, choicePanel != nil {
                        if let index { panel.buttons[index].performClick(nil) }
                        else { dismissChoices() }
                    }
                    mousePressed = false
                }
                if let index { panel.focus(index) }
            } else if event.type == .rightMouseDown {
                dismissChoices(); NSApp.postEvent(event, atStart: true)
            } else { NSApp.sendEvent(event) }
        }
    }
}
