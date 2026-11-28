import Carbon
import Foundation

struct GlobalShortcutDefinition: Equatable {
    let keyCode: UInt32
    let modifiers: UInt32
    let keyLabel: String

    var displayText: String {
        var result = ""
        if modifiers & UInt32(controlKey) != 0 { result += "\u{2303}" }
        if modifiers & UInt32(optionKey) != 0 { result += "\u{2325}" }
        if modifiers & UInt32(shiftKey) != 0 { result += "\u{21E7}" }
        if modifiers & UInt32(cmdKey) != 0 { result += "\u{2318}" }
        return result + keyLabel
    }
}

enum GlobalShortcutRules {
    static let defaultShortcut = GlobalShortcutDefinition(
        keyCode: UInt32(kVK_ANSI_J),
        modifiers: UInt32(controlKey | optionKey | cmdKey),
        keyLabel: "J"
    )

    static func makeShortcut(
        keyCode: UInt32,
        keyLabel: String,
        control: Bool,
        option: Bool,
        shift: Bool,
        command: Bool
    ) -> GlobalShortcutDefinition? {
        let normalizedLabel = keyLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalizedLabel.isEmpty else { return nil }

        var modifiers: UInt32 = 0
        if control { modifiers |= UInt32(controlKey) }
        if option { modifiers |= UInt32(optionKey) }
        if shift { modifiers |= UInt32(shiftKey) }
        if command { modifiers |= UInt32(cmdKey) }
        guard modifiers != 0 else { return nil }

        return GlobalShortcutDefinition(
            keyCode: keyCode,
            modifiers: modifiers,
            keyLabel: normalizedLabel
        )
    }

    static func keyLabel(for keyCode: UInt32, characters: String) -> String {
        switch Int(keyCode) {
        case kVK_Space: return "Space"
        case kVK_Return: return "Return"
        case kVK_Tab: return "Tab"
        case kVK_LeftArrow: return "\u{2190}"
        case kVK_RightArrow: return "\u{2192}"
        case kVK_UpArrow: return "\u{2191}"
        case kVK_DownArrow: return "\u{2193}"
        case kVK_F1: return "F1"
        case kVK_F2: return "F2"
        case kVK_F3: return "F3"
        case kVK_F4: return "F4"
        case kVK_F5: return "F5"
        case kVK_F6: return "F6"
        case kVK_F7: return "F7"
        case kVK_F8: return "F8"
        case kVK_F9: return "F9"
        case kVK_F10: return "F10"
        case kVK_F11: return "F11"
        case kVK_F12: return "F12"
        default: return characters.uppercased()
        }
    }

}

enum GlobalShortcutPreferences {
    private static let enabledKey = "sessionShortcutEnabled"
    private static let keyCodeKey = "sessionShortcutKeyCode"
    private static let modifiersKey = "sessionShortcutModifiers"
    private static let keyLabelKey = "sessionShortcutKeyLabel"

    static func load(defaults: UserDefaults = .standard) -> GlobalShortcutDefinition? {
        guard defaults.object(forKey: enabledKey) != nil else {
            return GlobalShortcutRules.defaultShortcut
        }
        guard defaults.bool(forKey: enabledKey) else { return nil }
        guard let keyCode = defaults.object(forKey: keyCodeKey) as? NSNumber,
              let modifiers = defaults.object(forKey: modifiersKey) as? NSNumber,
              let keyLabel = defaults.string(forKey: keyLabelKey),
              !keyLabel.isEmpty else {
            return GlobalShortcutRules.defaultShortcut
        }
        return GlobalShortcutDefinition(
            keyCode: keyCode.uint32Value,
            modifiers: modifiers.uint32Value,
            keyLabel: keyLabel
        )
    }

    static func save(_ shortcut: GlobalShortcutDefinition?, defaults: UserDefaults = .standard) {
        defaults.set(shortcut != nil, forKey: enabledKey)
        guard let shortcut else {
            defaults.removeObject(forKey: keyCodeKey)
            defaults.removeObject(forKey: modifiersKey)
            defaults.removeObject(forKey: keyLabelKey)
            return
        }
        defaults.set(Int(shortcut.keyCode), forKey: keyCodeKey)
        defaults.set(Int(shortcut.modifiers), forKey: modifiersKey)
        defaults.set(shortcut.keyLabel, forKey: keyLabelKey)
    }
}
