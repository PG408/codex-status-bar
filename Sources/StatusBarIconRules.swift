import Foundation

struct StatusBarIconSession {
    let id: String
    let provider: String
    let timestamp: Double
}

enum StatusBarIconRules {
    static let animationInterval: Double = 0.2
    enum Foreground: String { case black, white }

    struct TemplateResource {
        let bundleId: String
        let filenames: [String]
        var fallbackBundleIds: [String] = []
    }

    static func templateResource(provider: String) -> TemplateResource {
        provider == "claude"
            ? TemplateResource(bundleId: "com.anthropic.claudefordesktop",
                filenames: ["TrayIconTemplate@3x.png", "TrayIconTemplate@2x.png", "TrayIconTemplate.png"])
            : TemplateResource(bundleId: "com.openai.codex",
                filenames: ["chatgptTemplate@2x.png", "chatgptTemplate.png"], fallbackBundleIds: ["com.openai.chat"])
    }

    static func foreground(darkAppearance: Bool, highlighted: Bool) -> Foreground {
        darkAppearance || highlighted ? .white : .black
    }

    static func provider(leadProvider: String?, sessions: [StatusBarIconSession]) -> String {
        leadProvider ?? sessions.max { $0.timestamp == $1.timestamp ? $0.id < $1.id : $0.timestamp < $1.timestamp }?.provider ?? "codex"
    }

    static func tone(state: String, unread: Bool, hasVisibleSession: Bool) -> SessionRowStatus.Tone {
        hasVisibleSession ? SessionMenuRules.status(state: state, unread: unread).tone : .none
    }

    static func shouldAnimate(tone: SessionRowStatus.Tone) -> Bool { tone == .blue }

    static func opacity(tone: SessionRowStatus.Tone, frame: Int) -> Double {
        guard tone == .blue else { return 1 }
        return 0.8 + 0.2 * cos(Double(frame % 16) * 2 * .pi / 16)
    }
}

enum ApplicationIconGeometryRules {
    static let standardInset: CGFloat = 100.0 / 1024
    static let fallbackBounds = NSRect(x: standardInset, y: standardInset,
        width: 1 - 2 * standardInset, height: 1 - 2 * standardInset)

    // 归一化的位图坐标；以 alpha > 128 的主体确定边界，排除图标自带阴影。
    static func alphaBounds(width: Int, height: Int, alphaAt: (Int, Int) -> UInt8) -> NSRect? {
        guard width > 0, height > 0 else { return nil }
        var minX = width, minY = height, maxX = -1, maxY = -1
        for y in 0..<height { for x in 0..<width where alphaAt(x, y) > 128 {
            minX = min(minX, x); maxX = max(maxX, x)
            minY = min(minY, y); maxY = max(maxY, y)
        } }
        guard maxX >= minX, maxY >= minY else { return nil }
        return NSRect(x: CGFloat(minX) / CGFloat(width), y: CGFloat(minY) / CGFloat(height),
            width: CGFloat(maxX - minX + 1) / CGFloat(width), height: CGFloat(maxY - minY + 1) / CGFloat(height))
    }

    static func iconRect(sourceSize: NSSize?) -> NSRect {
        guard let size = sourceSize, size.width.isFinite, size.height.isFinite,
              size.width > 0, size.height > 0 else { return NSRect(x: 1, y: 1, width: 16, height: 16) }
        let scale = 16 / max(size.width, size.height)
        let width = size.width * scale, height = size.height * scale
        return NSRect(x: (18 - width) / 2, y: (18 - height) / 2, width: width, height: height)
    }

    static func badgeRect(iconRect: NSRect) -> NSRect {
        NSRect(x: iconRect.maxX - 5, y: iconRect.minY - 1, width: 6, height: 6)
    }
}
