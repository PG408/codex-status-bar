import AppKit

enum SessionStatusDrawing {
    static func color(_ tone: SessionRowStatus.Tone) -> NSColor? {
        switch tone {
        case .red: return .systemRed
        case .orange: return .systemOrange
        case .blue: return .systemBlue
        case .green: return .systemGreen
        case .none: return nil
        }
    }

    static func dot(in rect: NSRect, color: NSColor, opacity: Double = 1,
                    borderColor: NSColor = .windowBackgroundColor) {
        borderColor.setFill()
        NSBezierPath(ovalIn: rect).fill()
        color.withAlphaComponent(opacity).setFill()
        NSBezierPath(ovalIn: rect.insetBy(dx: 1.5, dy: 1.5)).fill()
    }
}

enum ApplicationStatusIconRenderer {
    static let gapWidth: CGFloat = 1

    static func image(source: NSImage?, provider: String, tone: SessionRowStatus.Tone,
                      opacity: Double = 1, foreground: NSColor? = nil) -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            // clear 仅擦除图标这一层，不能把菜单栏或截图的父背景一并擦掉。
            context.saveGState()
            context.beginTransparencyLayer(in: NSRect(x: 0, y: 0, width: 18, height: 18), auxiliaryInfo: nil)
            defer { context.endTransparencyLayer(); context.restoreGState() }
            let iconRect = ApplicationIconGeometryRules.iconRect(sourceSize: source?.size)
            let badgeRect = ApplicationIconGeometryRules.badgeRect(iconRect: iconRect)
            if let source {
                context.saveGState()
                context.beginTransparencyLayer(auxiliaryInfo: nil)
                source.draw(in: iconRect, from: .zero, operation: .sourceOver, fraction: 1)
                if let foreground {
                    foreground.setFill()
                    NSRect(x: 0, y: 0, width: 18, height: 18).fill(using: .sourceIn)
                }
                context.endTransparencyLayer()
                context.restoreGState()
            } else {
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: NSFont.monospacedSystemFont(ofSize: 10, weight: .semibold), .foregroundColor: NSColor.labelColor,
                ]
                let text = SessionMenuRules.sourceAbbreviation(provider: provider) as NSString
                let size = text.size(withAttributes: attributes)
                text.draw(at: NSPoint(x: (18 - size.width) / 2, y: (18 - size.height) / 2), withAttributes: attributes)
            }
            if let color = SessionStatusDrawing.color(tone) {
                context.saveGState()
                context.setBlendMode(.clear)
                context.fillEllipse(in: badgeRect.insetBy(dx: -gapWidth, dy: -gapWidth))
                context.restoreGState()
                color.withAlphaComponent(opacity).setFill()
                NSBezierPath(ovalIn: badgeRect).fill()
            }
            return true
        }
        image.isTemplate = false
        return image
    }
}
