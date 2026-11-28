import Carbon
import Cocoa

final class GlobalHotKeyRegistrar {
    private let action: () -> Void
    private var handler: EventHandlerRef?
    private var hotKey: EventHotKeyRef?
    private static let signature: OSType = 0x41475342 // AGSB

    init(action: @escaping () -> Void) {
        self.action = action
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, pointer in
            guard let event, let pointer else { return OSStatus(eventNotHandledErr) }
            var id = EventHotKeyID()
            guard GetEventParameter(event, OSType(kEventParamDirectObject), OSType(typeEventHotKeyID), nil,
                MemoryLayout<EventHotKeyID>.size, nil, &id) == noErr,
                id.signature == GlobalHotKeyRegistrar.signature, id.id == 1 else { return OSStatus(eventNotHandledErr) }
            let registrar = Unmanaged<GlobalHotKeyRegistrar>.fromOpaque(pointer).takeUnretainedValue()
            DispatchQueue.main.async { [weak registrar] in registrar?.action() }
            return noErr
        }, 1, &type, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }

    @discardableResult
    func register(_ shortcut: GlobalShortcutDefinition?) -> Bool {
        unregister()
        guard let shortcut else { return true }
        guard handler != nil else { return false }
        let status = RegisterEventHotKey(shortcut.keyCode, shortcut.modifiers,
            EventHotKeyID(signature: Self.signature, id: 1), GetApplicationEventTarget(), 0, &hotKey)
        if status != noErr { hotKey = nil }
        return status == noErr
    }

    func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
    }

    deinit {
        unregister()
        if let handler { RemoveEventHandler(handler) }
    }
}

final class ShortcutRecorderView: NSView {
    var capture: ((GlobalShortcutDefinition?) -> Void)?
    var cancel: (() -> Void)?
    override var acceptsFirstResponder: Bool { true }

    override func keyDown(with event: NSEvent) {
        guard !event.isARepeat else { return }
        if event.keyCode == kVK_Escape { cancel?(); return }
        if event.keyCode == kVK_Delete || event.keyCode == kVK_ForwardDelete { capture?(nil); return }
        let flags = event.modifierFlags
        if let shortcut = GlobalShortcutRules.makeShortcut(keyCode: UInt32(event.keyCode),
            keyLabel: GlobalShortcutRules.keyLabel(for: UInt32(event.keyCode), characters: event.charactersIgnoringModifiers ?? ""),
            control: flags.contains(.control), option: flags.contains(.option), shift: flags.contains(.shift), command: flags.contains(.command)) {
            capture?(shortcut)
        }
    }
}

final class ShortcutRecorder: NSWindowController, NSWindowDelegate {
    var onFinish: ((GlobalShortcutDefinition?, Bool) -> Void)?
    private var finished = false

    init() {
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 440, height: 150),
            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init(window: panel)
        panel.title = "Set Shortcut…"
        panel.delegate = self
        let view = ShortcutRecorderView(frame: panel.contentView!.bounds)
        panel.contentView = view
        let label = NSTextField(wrappingLabelWithString: "Press a shortcut with Control, Option, Shift or Command.\nEscape cancels. Delete clears the shortcut.")
        label.frame = NSRect(x: 24, y: 52, width: 392, height: 72)
        view.addSubview(label)
        let clear = NSButton(title: "Clear Shortcut", target: self, action: #selector(clearShortcut))
        clear.frame = NSRect(x: 24, y: 16, width: 150, height: 28); view.addSubview(clear)
        view.capture = { [weak self] in self?.finish($0, saved: true) }
        view.cancel = { [weak self] in self?.finish(nil, saved: false) }
        panel.initialFirstResponder = view
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    @objc private func clearShortcut() { finish(nil, saved: true) }
    func windowShouldClose(_ sender: NSWindow) -> Bool { finish(nil, saved: false); return true }

    private func finish(_ shortcut: GlobalShortcutDefinition?, saved: Bool) {
        guard !finished else { return }
        finished = true
        close()
        onFinish?(shortcut, saved)
    }
}
