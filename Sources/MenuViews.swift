import AppKit

final class SessionGroupHeaderView: NSView {
    private let titleField = NSTextField(labelWithString: "")
    private let countField = NSTextField(labelWithString: "")
    private let rowH: CGFloat = 14
    private let titleX: CGFloat = 22
    private let rightPad: CGFloat = 14

    init(title: String, count: Int, width: CGFloat) {
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: rowH))
        autoresizingMask = [.width]

        titleField.stringValue = title
        titleField.font = .systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize - 3, weight: .regular)
        titleField.textColor = .tertiaryLabelColor
        titleField.lineBreakMode = .byTruncatingTail
        titleField.allowsDefaultTighteningForTruncation = false
        addSubview(titleField)

        countField.stringValue = "\(count)"
        countField.font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize - 3, weight: .regular)
        countField.textColor = .tertiaryLabelColor
        countField.alignment = .right
        addSubview(countField)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        let countW: CGFloat = 26
        countField.frame = NSRect(x: bounds.width - rightPad - countW,
                                  y: 0,
                                  width: countW,
                                  height: 14)
        titleField.frame = NSRect(x: titleX,
                                  y: 0,
                                  width: max(80, countField.frame.minX - titleX - 8),
                                  height: 14)
    }
}

final class MenuSectionHeaderView: NSView {
    private let titleField = NSTextField(labelWithString: "")
    private let rowH: CGFloat = 24
    private let titleX: CGFloat = 22

    init(title: String, width: CGFloat) {
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: rowH))
        autoresizingMask = [.width]

        titleField.stringValue = title
        titleField.font = .systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize - 1, weight: .semibold)
        titleField.textColor = .secondaryLabelColor
        titleField.lineBreakMode = .byTruncatingTail
        addSubview(titleField)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        titleField.frame = NSRect(x: titleX,
                                  y: (rowH - 16) / 2,
                                  width: max(80, bounds.width - titleX - 14),
                                  height: 16)
    }
}
// 选中时只将描边换为白色，圆点保留状态色；普通状态使用菜单背景色描边。
final class SessionStatusDotView: NSView {
    var color: NSColor? { didSet { needsDisplay = true } }
    var borderColor: NSColor = .windowBackgroundColor { didSet { needsDisplay = true } }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard let color else { return }
        SessionStatusDrawing.dot(in: bounds, color: color, borderColor: borderColor)
    }
}

final class SessionAttentionSymbolView: NSView {
    var symbolName: String? { didSet { needsDisplay = true } }
    var tone: SessionRowStatus.Tone = .none { didSet { needsDisplay = true } }
    var selected = false { didSet { needsDisplay = true } }
    override func draw(_ dirtyRect: NSRect) {
        guard let symbolName, let color = SessionStatusDrawing.color(tone),
              let symbol = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil) else { return }
        // 单色遮罩保留问号等透明细节，避免 palette 将多层符号填成同色实心块。
        let image = NSImage(size: bounds.size, flipped: false) { rect in
            symbol.draw(in: rect.insetBy(dx: 1, dy: 1))
            color.setFill()
            rect.fill(using: .sourceIn)
            return true
        }
        NSGraphicsContext.saveGraphicsState()
        if selected { NSGraphicsContext.current?.cgContext.setShadow(offset: .zero, blur: 2, color: NSColor.white.cgColor) }
        image.draw(in: bounds)
        NSGraphicsContext.restoreGraphicsState()
    }
}

final class SessionRowView: NSView {
    let id: String
    var onClick: (() -> Void)?
    private let nameField = NSTextField(labelWithString: "")
    private let timerField = NSTextField(labelWithString: "")
    private let cliField = NSTextField(labelWithString: "CLI")
    private let sourceView = NSImageView()
    private let fallbackField = NSTextField(labelWithString: "")
    private let statusDot = SessionStatusDotView()
    private let attentionView = SessionAttentionSymbolView()
    private let highlightView = NSVisualEffectView()
    private let rowH: CGFloat = 24
    private var hovered = false
    private var statusTone: SessionRowStatus.Tone = .none

    init(id: String, width: CGFloat) {
        self.id = id
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: rowH))
        autoresizingMask = [.width]
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        highlightView.material = .selection
        highlightView.state = .active
        highlightView.isEmphasized = true
        highlightView.wantsLayer = true
        highlightView.layer?.cornerRadius = 5
        highlightView.isHidden = true
        addSubview(highlightView)
        nameField.font = .menuFont(ofSize: 0)
        timerField.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        timerField.alignment = .right
        cliField.font = .monospacedSystemFont(ofSize: 9, weight: .medium)
        cliField.alignment = .right
        fallbackField.font = .monospacedSystemFont(ofSize: 10, weight: .semibold)
        fallbackField.alignment = .center
        for field in [nameField, timerField, cliField, fallbackField] {
            field.lineBreakMode = .byTruncatingTail
            field.isSelectable = false
            addSubview(field)
        }
        fallbackField.lineBreakMode = .byClipping
        sourceView.imageScaling = .scaleProportionallyDown
        addSubview(sourceView)
        addSubview(statusDot)
        addSubview(attentionView)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override var acceptsFirstResponder: Bool { true }

    func configure(name: String, timer: String?, provider: String, sourceIcon: NSImage?,
                   status: SessionRowStatus, isCLI: Bool, unread: Bool = false, attentionSymbol: String? = nil) {
        nameField.stringValue = name
        nameField.font = unread ? .systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize, weight: .bold) : .menuFont(ofSize: 0)
        toolTip = status.text
        timerField.stringValue = timer ?? ""
        timerField.isHidden = timer == nil
        cliField.isHidden = !isCLI
        sourceView.image = sourceIcon
        sourceView.isHidden = sourceIcon == nil
        fallbackField.stringValue = SessionMenuRules.sourceAbbreviation(provider: provider)
        fallbackField.isHidden = sourceIcon != nil
        statusTone = status.tone
        attentionView.symbolName = attentionSymbol
        attentionView.tone = status.tone
        attentionView.isHidden = attentionSymbol == nil
        statusDot.isHidden = status.tone == .none
        setAccessibilityLabel(name)
        setAccessibilityValue([provider == "claude" ? "Claude" : "Codex", status.text, timer, isCLI ? "CLI" : nil]
            .compactMap { $0 }.joined(separator: ", "))
        updateColors()
        needsLayout = true
        layoutSubtreeIfNeeded()
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        highlightView.frame = bounds.insetBy(dx: 5, dy: 0)
        sourceView.frame = NSRect(x: 22, y: 4, width: 16, height: 16)
        fallbackField.frame = NSRect(x: 16, y: 4, width: 28, height: 16)
        statusDot.frame = NSRect(x: 32, y: 2, width: 9, height: 9)
        let timerWidth: CGFloat = timerField.isHidden ? 0 : 74
        let timerX = width - 12 - timerWidth
        let cliWidth: CGFloat = cliField.isHidden ? 0 : 26
        let cliRight = timerX - (timerField.isHidden ? 0 : 8)
        cliField.frame = NSRect(x: cliRight - cliWidth, y: 5.5, width: cliWidth, height: 13)
        let titleRight = cliRight - cliWidth - (cliField.isHidden ? 0 : 8)
        nameField.frame = NSRect(x: 46, y: 3.5, width: max(0, titleRight - 46), height: 17)
        if !attentionView.isHidden {
            let measured = ceil((nameField.stringValue as NSString).size(withAttributes: [.font: nameField.font!]).width)
            nameField.frame.size.width = min(measured, max(0, titleRight - 46 - 20))
            attentionView.frame = NSRect(x: nameField.frame.maxX + 4, y: 4, width: 16, height: 16)
        }
        timerField.frame = NSRect(x: timerX, y: 3.5, width: timerWidth, height: 17)
    }

    private func updateColors() {
        statusDot.color = SessionStatusDrawing.color(statusTone)
        statusDot.borderColor = hovered ? .white : .windowBackgroundColor
        attentionView.selected = hovered
        let selected = NSColor.selectedMenuItemTextColor
        nameField.textColor = hovered ? selected : .labelColor
        for field in [timerField, cliField, fallbackField] {
            field.textColor = hovered ? selected : .secondaryLabelColor
        }
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with event: NSEvent) { setHover(true) }
    override func mouseExited(with event: NSEvent) { setHover(false) }
    func setHover(_ value: Bool) {
        hovered = value
        highlightView.isHidden = !value
        updateColors()
    }
    override func mouseDown(with event: NSEvent) { onClick?() }
    override func accessibilityPerformPress() -> Bool { onClick?(); return true }
    override func keyDown(with event: NSEvent) {
        if event.charactersIgnoringModifiers == "\r" || event.charactersIgnoringModifiers == " " { onClick?() }
        else { super.keyDown(with: event) }
    }
}
