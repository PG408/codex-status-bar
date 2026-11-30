import AppKit

final class SettingsChoiceButton: NSButton {
    override var isFlipped: Bool { false }
    override func accessibilityPerformPress() -> Bool {
        guard isEnabled else { return false }
        performClick(nil)
        return true
    }
    var highlightedChoice = false { didSet { needsDisplay = true } }
    override var allowsVibrancy: Bool { false }
    override func draw(_ dirtyRect: NSRect) {
        if highlightedChoice {
            NSColor.selectedContentBackgroundColor.setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 4, yRadius: 4).fill()
        }
        let color: NSColor = highlightedChoice ? .selectedMenuItemTextColor : .labelColor
        if state == .on {
            CompactMenuText.draw("✓", font: font!, color: color, alignment: .center,
                bounds: NSRect(x: 4, y: 0, width: 18, height: bounds.height))
        }
        CompactMenuText.draw(title, font: font!, color: color, alignment: .left,
            bounds: NSRect(x: 26, y: 0, width: bounds.width-32, height: bounds.height))
    }
}

// 浮层留在同一个 NSMenuItem.view 内；由显式跟踪循环处理事件，避免 NSMenu 吞掉 Esc 或关闭父菜单。
final class SettingsChoicePanel: NSView {
    let choices: [SettingsChoice]
    private(set) var buttons: [SettingsChoiceButton] = []
    var onSelection: ((SettingsChoiceValue) -> Void)?
    private(set) var focusedIndex: Int
    override var isFlipped: Bool { true }
    override var allowsVibrancy: Bool { false }
    override var acceptsFirstResponder: Bool { true }

    init(choices: [SettingsChoice], selected: SettingsChoiceValue?) {
        self.choices = choices
        focusedIndex = choices.firstIndex { $0.value == selected } ?? 0
        let font = NSFont.menuFont(ofSize: 0)
        let textWidth = choices.map { CompactMenuText.width($0.title, font: font) }.max() ?? 0
        super.init(frame: NSRect(x: 0, y: 0, width: max(144, ceil(textWidth+40)),
            height: CGFloat(choices.count)*SettingsPanelRules.choiceRowHeight + 2*SettingsPanelRules.choicePadding))
        wantsLayer = true
        layer?.zPosition = 1
        layer?.cornerRadius = 7
        layer?.shadowColor = NSColor.black.cgColor; layer?.shadowOpacity = 0.25
        layer?.shadowRadius = 5; layer?.shadowOffset = NSSize(width: 0, height: -2)
        setAccessibilityRole(.menu)
        for (index, choice) in choices.enumerated() {
            let button = SettingsChoiceButton(title: choice.title, target: self, action: #selector(selectChoice(_:)))
            button.font = font; button.isBordered = false; button.tag = index
            button.frame = NSRect(x: 4, y: SettingsPanelRules.choicePadding+CGFloat(index)*SettingsPanelRules.choiceRowHeight,
                                  width: bounds.width-8, height: SettingsPanelRules.choiceRowHeight)
            button.state = choice.value == selected ? .on : .off
            button.setAccessibilityRole(.menuItem); button.setAccessibilityLabel(choice.title)
            button.setAccessibilityValue(button.state == .on ? "Selected" : "")
            addSubview(button); buttons.append(button)
        }
        focus(focusedIndex)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func draw(_ dirtyRect: NSRect) {
        // 覆盖下层设置文字；同一窗口内的浮层不依赖 WindowServer 的跨窗口模糊。
        let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.25, dy: 0.25), xRadius: 7, yRadius: 7)
        NSColor.windowBackgroundColor.withAlphaComponent(1).setFill(); path.fill()
        NSColor.separatorColor.setStroke(); path.lineWidth = 0.5; path.stroke()
    }
    func focus(_ index: Int) {
        guard !buttons.isEmpty else { return }
        let previous = focusedIndex
        focusedIndex = (index + buttons.count) % buttons.count
        for (index, button) in buttons.enumerated() { button.highlightedChoice = index == focusedIndex }
        if window != nil && previous != focusedIndex { NSAccessibility.post(element: buttons[focusedIndex], notification: .focusedUIElementChanged) }
    }
    func index(at point: NSPoint) -> Int? { buttons.firstIndex { $0.frame.contains(point) } }
    func selectFocused() { buttons[focusedIndex].performClick(nil) }
    @objc private func selectChoice(_ sender: NSButton) { onSelection?(choices[sender.tag].value) }
}
