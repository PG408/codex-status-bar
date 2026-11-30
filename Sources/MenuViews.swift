import AppKit
import CoreText

enum MenuTypography {
    static let textFieldInset: CGFloat = {
        let field = NSTextField(labelWithString: "M")
        field.font = .menuFont(ofSize: 0)
        return (field.cell!.cellSize.width - (field.stringValue as NSString).size(withAttributes: [.font: field.font!]).width) / 2
    }()
    static let summary = NSFont.systemFont(ofSize: 11, weight: .medium)
    static let group = NSFont.systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize - 3, weight: .regular)
    static let section = NSFont.systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize - 1, weight: .semibold)
    static let time = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .regular)
    static func title(unread: Bool) -> NSFont {
        unread ? .systemFont(ofSize: NSFont.menuFont(ofSize: 0).pointSize, weight: .bold) : .menuFont(ofSize: 0)
    }
}

// 紧凑菜单文字共用测量、基线和绘制，避免 NSTextFieldCell 的隐含内边距。
enum CompactMenuText {
    static let horizontalInset: CGFloat = 1
    static func width(_ text: String, font: NSFont) -> CGFloat {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font]))
        let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        return ceil(max(CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)), ink.maxX) - min(0, ink.minX)) + 2
    }

    static func baseline(font: NSFont, bounds: NSRect) -> CGFloat {
        bounds.midY - (font.ascender + font.descender) / 2
    }

    static func draw(_ text: String, font: NSFont, color: NSColor, alignment: NSTextAlignment, bounds: NSRect) {
        guard !text.isEmpty else { return }
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        var line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
        let rect = bounds.insetBy(dx: horizontalInset, dy: 0)
        if CTLineGetTypographicBounds(line, nil, nil, nil) > Double(rect.width) {
            let token = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: attributes))
            line = CTLineCreateTruncatedLine(line, Double(rect.width), .end, token) ?? line
        }
        let ink = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        let x: CGFloat
        switch alignment {
        case .right: x = rect.maxX - ink.maxX
        case .center: x = rect.midX - ink.midX
        default: x = rect.minX - min(0, ink.minX)
        }
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        context.clip(to: bounds)
        context.textMatrix = .identity
        context.textPosition = NSPoint(x: x, y: baseline(font: font, bounds: bounds))
        CTLineDraw(line, context)
        context.restoreGState()
    }
}

final class CompactMenuTextField: NSTextField {
    override var isFlipped: Bool { false }
    var textBaseline: CGFloat { CompactMenuText.baseline(font: font!, bounds: bounds) }
    override var intrinsicContentSize: NSSize {
        NSSize(width: CompactMenuText.width(stringValue, font: font!), height: ceil(font!.ascender - font!.descender))
    }
    override func draw(_ dirtyRect: NSRect) {
        CompactMenuText.draw(stringValue, font: font!, color: textColor ?? .labelColor, alignment: alignment, bounds: bounds)
    }
}

final class SessionSummaryTagView: NSView {
    let summaryTag: MenuSummaryTag
    let label = CompactMenuTextField(labelWithString: "")
    init(tag: MenuSummaryTag) {
        self.summaryTag = tag
        let font = MenuTypography.summary
        let width = CompactMenuText.width(tag.text, font: font) + 12
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: 20))
        label.stringValue = tag.text; label.font = font
        label.textColor = SessionStatusDrawing.color(tag.tone) ?? .secondaryLabelColor
        label.frame = NSRect(x: 6, y: 3, width: width - 12, height: 15)
        addSubview(label)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func draw(_ dirtyRect: NSRect) {
        let color = SessionStatusDrawing.color(summaryTag.tone) ?? .secondaryLabelColor
        color.withAlphaComponent(0.12).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 4, yRadius: 4).fill()
    }
}

final class SessionSummaryView: NSView {
    init(tags: [MenuSummaryTag], width: CGFloat) {
        var positioned: [(SessionSummaryTagView, CGFloat, CGFloat)] = []
        var x = SessionMenuRules.contentInset
        var row: CGFloat = 0
        for tag in tags {
            let view = SessionSummaryTagView(tag: tag)
            if x > SessionMenuRules.contentInset && x + view.frame.width > width - 14 { row += 1; x = SessionMenuRules.contentInset }
            positioned.append((view, x, row)); x += view.frame.width + 6
        }
        let height = 32 + row * 26
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: height))
        autoresizingMask = [.width]
        setAccessibilityElement(true)
        setAccessibilityRole(.staticText)
        setAccessibilityLabel(tags.map(\.text).joined(separator: " · "))
        for (view, x, row) in positioned {
            view.frame.origin = NSPoint(x: x, y: height - 26 - row * 26)
            addSubview(view)
        }
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}

final class SessionGroupHeaderView: NSView {
    private let titleField = CompactMenuTextField(labelWithString: "")
    private let countField = CompactMenuTextField(labelWithString: "")
    private let rowH: CGFloat = 14
    private let titleX = SessionMenuRules.contentInset - CompactMenuText.horizontalInset
    private let rightPad: CGFloat = 14

    init(title: String, count: Int, width: CGFloat) {
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: rowH))
        autoresizingMask = [.width]

        titleField.stringValue = title
        titleField.font = MenuTypography.group
        titleField.textColor = .secondaryLabelColor
        titleField.lineBreakMode = .byTruncatingTail
        titleField.allowsDefaultTighteningForTruncation = false
        addSubview(titleField)

        countField.stringValue = "\(count)"
        countField.font = titleField.font
        countField.textColor = .secondaryLabelColor
        countField.alignment = .right
        addSubview(countField)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        let countW = countField.intrinsicContentSize.width
        countField.frame = NSRect(x: bounds.width - rightPad - countW,
                                  y: 0,
                                  width: countW,
                                  height: 14)
        titleField.frame = NSRect(x: titleX,
                                  y: 0,
                                  width: max(0, countField.frame.minX - titleX - 12),
                                  height: 14)
    }
}

final class MenuSectionHeaderView: NSView {
    private let titleField = NSTextField(labelWithString: "")
    private let rowH: CGFloat = 24
    private let titleX = SessionMenuRules.contentInset - MenuTypography.textFieldInset

    init(title: String, width: CGFloat) {
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: rowH))
        autoresizingMask = [.width]

        titleField.stringValue = title
        titleField.font = MenuTypography.section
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
    static func requiredTitleWidth(_ field: NSTextField) -> CGFloat {
        // intrinsicContentSize 不包含 NSTextFieldCell 绘制所需的全部水平内边距。
        ceil(max(field.intrinsicContentSize.width, field.cell?.cellSize.width ?? 0))
    }
    let id: String
    var onClick: (() -> Void)?
    private let nameField = NSTextField(labelWithString: "")
    private let timerField = CompactMenuTextField(labelWithString: "")
    private let cliField = NSTextField(labelWithString: "CLI")
    private let sourceView = NSImageView()
    private let fallbackField = NSTextField(labelWithString: "")
    private let statusDot = SessionStatusDotView()
    private let attentionView = SessionAttentionSymbolView()
    private let highlightView = NSVisualEffectView()
    private let rowH: CGFloat = 24
    private var hovered = false
    private var statusTone: SessionRowStatus.Tone = .none
    private var timeColumnWidth: CGFloat = 74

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
        timerField.font = MenuTypography.time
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
                   status: SessionRowStatus, isCLI: Bool, unread: Bool = false, attentionSymbol: String? = nil,
                   timeColumnWidth: CGFloat = 74) {
        self.timeColumnWidth = timeColumnWidth
        nameField.stringValue = name
        nameField.font = MenuTypography.title(unread: unread)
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
        highlightView.frame = bounds.insetBy(dx: SessionMenuRules.selectionInset, dy: 0)
        sourceView.frame = NSRect(x: SessionMenuRules.contentInset, y: 4, width: 16, height: 16)
        fallbackField.frame = NSRect(x: SessionMenuRules.contentInset - 6, y: 4, width: 28, height: 16)
        statusDot.frame = NSRect(x: SessionMenuRules.contentInset + 10, y: 2, width: 9, height: 9)
        let timerWidth: CGFloat = timerField.isHidden ? 0 : timeColumnWidth
        let timerX = width - SessionMenuRules.rowRightInset - timerWidth
        let cliWidth: CGFloat = cliField.isHidden ? 0 : 26
        let cliRight = timerX - (timerField.isHidden ? 0 : SessionMenuRules.rowTimeGap)
        cliField.frame = NSRect(x: cliRight - cliWidth, y: 5.5, width: cliWidth, height: 13)
        let titleRight = cliRight - cliWidth - (cliField.isHidden ? 0 : 8)
        let titleX = SessionMenuRules.rowTitleInset
        nameField.frame = NSRect(x: titleX, y: 3.5, width: max(0, titleRight - titleX), height: 17)
        if !attentionView.isHidden {
            let measured = Self.requiredTitleWidth(nameField)
            nameField.frame.size.width = min(measured, max(0, titleRight - titleX - 20))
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
