import Foundation

/// Coalesces snapshot-generated notifications and ignores appearances that settle
/// back to the one already rendered. Record before assigning the status image.
struct StatusAppearanceRefreshGate {
    private var renderedAppearance: String?
    private var refreshPending = false

    mutating func recordRenderedAppearance(_ appearance: String) {
        renderedAppearance = appearance
    }

    mutating func requestRefresh() -> Bool {
        guard !refreshPending else { return false }
        refreshPending = true
        return true
    }

    mutating func resolveRefresh(_ settledAppearance: String) -> Bool {
        refreshPending = false
        guard renderedAppearance != settledAppearance else { return false }
        renderedAppearance = settledAppearance
        return true
    }
}
