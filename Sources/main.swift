import Cocoa
import Darwin

final class StatusController: NSObject, NSMenuDelegate {
    private static let mainStatusItemAutosaveName = "main-status-item-v1"

    enum State: String {
        case idle
        case done
        case thinking
        case tool
        case compacting
        case permission
        case needsInput = "needs_input"
        case waiting
    }

    enum IconStyle: String {
        case `default`
        case pet
    }

    struct PetAnimation {
        let row: Int
        let frames: Int
    }

    struct PetInfo {
        let id: String
        let displayName: String
        let spritesheetPath: String
    }

    let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let statusMenu = NSMenu()
    var defaultStateDir: String { (RuntimeEnvironment.dataRoot() as NSString).appendingPathComponent("state.d") }
    var defaultLegacyStatePath: String { (RuntimeEnvironment.dataRoot() as NSString).appendingPathComponent("state.json") }
    let defaultThreadMetadataPath = (NSHomeDirectory() as NSString).appendingPathComponent(".codex/state_5.sqlite")
    let defaultSessionIndexPath = (NSHomeDirectory() as NSString).appendingPathComponent(".codex/session_index.jsonl")
    let defaultGlobalStatePath = (NSHomeDirectory() as NSString).appendingPathComponent(".codex/.codex-global-state.json")
    let defaultClaudeMetadataPath = (NSHomeDirectory() as NSString)
        .appendingPathComponent("Library/Application Support/Claude/claude-code-sessions")
    let pollInterval: TimeInterval = 0.4
    let maintenanceInterval: TimeInterval = 5
    let autoExitDelay: TimeInterval = 20
    let defaultThreadName = "Unknown"
    let sideChatRestingMenuHideAfter: TimeInterval = 5 * 60
    let statusIconWidth: CGFloat = 18
    let statusIconLeftInset: CGFloat = 1
    let statusIconTextGap: CGFloat = 2
    let statusIconTimerGap: CGFloat = 2
    let statusTextTimerGap: CGFloat = 6
    let statusTimerSafetyPadding: CGFloat = 1
    let statusVerticalInset: CGFloat = 2

    var stateDir: String {
        RuntimeEnvironment.value("STATE_DIR") ?? defaultStateDir
    }

    var legacyStatePath: String {
        RuntimeEnvironment.value("STATE_PATH") ?? defaultLegacyStatePath
    }

    var threadMetadataPath: String {
        RuntimeEnvironment.value("THREAD_DB_PATH") ?? defaultThreadMetadataPath
    }

    var sessionIndexPath: String {
        ProcessInfo.processInfo.environment["CODEX_SESSION_INDEX_PATH"] ?? defaultSessionIndexPath
    }

    var globalStatePath: String {
        ProcessInfo.processInfo.environment["CODEX_GLOBAL_STATE_PATH"] ?? defaultGlobalStatePath
    }

    var claudeMetadataPath: String {
        RuntimeEnvironment.value("CLAUDE_METADATA_PATH") ?? ProcessInfo.processInfo.environment["CLAUDE_STATUSBAR_METADATA_PATH"] ?? defaultClaudeMetadataPath
    }

    var pollTimer: Timer?
    var notNeededSince: Date?

    struct Session {
        struct FocusTarget {
            var kind: String

            init(object: [String: Any]?) {
                self.kind = object?["kind"] as? String ?? "none"
            }
        }

        var id: String
        var state: State
        var label: String
        var tool: String
        var sessionKind: String
        var threadName: String
        var project: String
        var sessionId: String
        var provider: String
        var hostSessionId: String
        var completionState: String
        var completedAt: Double
        var taskStartedAt: Double
        var turnId: String
        var mainTurnId: String
        var notificationTurnId: String
        var pid: Int32
        var entrypoint: String
        var entrypointSource: String
        var termProgram: String
        var focusTarget: FocusTarget
        var activity: String
        var activeSubagentKey: String
        var transcript: String
        var subagentTranscript: String
        var subagentTranscriptKey: String
        var mainState: State
        var mainLabel: String
        var mainTool: String
        var mainStartedAt: Double
        var started: Bool
        var startedAt: Double
        var ts: Double
        var visibleUntilMs: Double
        var effectiveState: State

        init(json object: [String: Any], id: String) {
            self.id = id
            self.state = State(rawValue: object["state"] as? String ?? "idle") ?? .idle
            self.label = object["label"] as? String ?? ""
            self.tool = object["tool"] as? String ?? ""
            self.sessionKind = object["sessionKind"] as? String ?? ""
            self.threadName = object["threadName"] as? String ?? ""
            self.project = object["project"] as? String ?? ""
            self.sessionId = object["sessionId"] as? String ?? id
            self.provider = object["provider"] as? String ?? "codex"
            self.hostSessionId = object["hostSessionId"] as? String ?? ""
            self.turnId = object["turnId"] as? String ?? ""
            self.pid = Int32(truncatingIfNeeded: (object["pid"] as? NSNumber)?.intValue ?? 0)
            self.entrypoint = object["entrypoint"] as? String ?? ""
            self.entrypointSource = object["entrypointSource"] as? String ?? ""
            self.termProgram = object["termProgram"] as? String ?? object["term_program"] as? String ?? ""
            self.focusTarget = FocusTarget(object: object["focusTarget"] as? [String: Any])
            self.activity = object["activity"] as? String ?? ""
            self.activeSubagentKey = object["activeSubagentKey"] as? String ?? ""
            self.transcript = object["transcript"] as? String ?? object["transcript_path"] as? String ?? ""
            self.subagentTranscript = object["subagentTranscript"] as? String ?? ""
            self.subagentTranscriptKey = object["subagentTranscriptKey"] as? String ?? ""
            let statusFacts = object["statusFacts"] as? [String: Any]
            let mainFact = statusFacts?["main"] as? [String: Any]
            self.mainState = State(rawValue: mainFact?["state"] as? String ?? self.state.rawValue) ?? self.state
            self.mainLabel = mainFact?["label"] as? String ?? self.label
            self.mainTool = mainFact?["tool"] as? String ?? self.tool
            self.mainStartedAt = (mainFact?["startedAt"] as? NSNumber)?.doubleValue ?? 0
            self.mainTurnId = mainFact?["turnId"] as? String ?? self.turnId
            let taskRecord = object["taskRecord"] as? [String: Any]
            self.completionState = taskRecord?["state"] as? String ?? ""
            self.completedAt = (taskRecord?["completedAt"] as? NSNumber)?.doubleValue ?? 0
            self.taskStartedAt = (taskRecord?["startedAt"] as? NSNumber)?.doubleValue ?? 0
            self.notificationTurnId = self.mainTurnId.isEmpty ? taskRecord?["turnId"] as? String ?? "" : self.mainTurnId
            self.started = object["started"] as? Bool ?? false
            self.startedAt = (object["startedAt"] as? NSNumber)?.doubleValue ?? 0
            self.ts = (object["ts"] as? NSNumber)?.doubleValue ?? 0
            self.visibleUntilMs = (object["visibleUntilMs"] as? NSNumber)?.doubleValue ?? 0
            self.effectiveState = self.state
        }
    }

    var sessions: [String: Session] = [:]
    var threadMetadata: [String: ThreadMetadata] = [:]
    var claudeThreadMetadata: [String: ClaudeSessionMetadata] = [:]
    var claudeDeletedSessionIds: Set<String> = []
    var claudeMissingSince: [String: Double] = [:]
    lazy var claudeMetadataStore = ClaudeSessionMetadataStore(rootPath: claudeMetadataPath)
    lazy var threadMetadataStore = ThreadMetadataStore(sqlitePath: threadMetadataPath)
    let transcriptTurnStore = TranscriptTurnStore()
    let taskTimingStore = TaskTimingStore()
    var activeV2SubagentStartedAt: [String: Double] = [:]
    var v2SubagentPresentedSessionIds: Set<String> = []
    lazy var sessionIndexStore = SessionIndexStore(path: sessionIndexPath)
    var indexedSessionIds: Set<String> = []
    lazy var deletedThreadStore = DeletedThreadStore(path: globalStatePath)
    var deletedSessionIds: Set<String> = []
    var fileMTimes: [String: Date] = [:]
    var legacyMTime: Date = .distantPast
    var codexDesktopProcessCache = TimedBooleanCache()
    var claudeDesktopProcessCache = TimedBooleanCache()
    var desktopSessionProcessCaches: [Int32: TimedBooleanCache] = [:]
    var lastMaintenanceTickAt: TimeInterval?
    var lastObservedActiveElapsedSecond: Int?
    var lastObservedMenuSecond: Int?
    var menuIsOpen = false
    var sessionMenuItems: [(item: NSMenuItem, id: String)] = []
    var hideIdleAfter: TimeInterval {
        let stored = UserDefaults.standard.object(forKey: "hideIdleAfter") as? Double ?? 1800
        guard stored > 0 else { return SessionStateRules.sessionRetentionAfter }
        return min(stored, SessionStateRules.sessionRetentionAfter)
    }

    var activeProvider = "codex"
    let applicationIcons = ApplicationIconStore()
    var sessionSectionItemCount = 0
    var displayedSections: [MenuSessionSection] = []
    var displayedSummary = ""
    var activeLabel = ""
    var activeStartedAt: Double = 0
    var activeState: State = .idle
    var activeIconWarning = false
    var frameIndex = 0
    var lastLoggedSignature = ""

    var showTimer = true
    var showStatusText = true
    var playNotificationSounds = true
    var iconStyle: IconStyle = .default
    var selectedPetId = ""
    lazy var pets: [PetInfo] = loadPets()
    var petImageCache: [String: NSImage] = [:]
    var lastSoundState: State = .idle
    let notificationObservationStartedAt = Date().timeIntervalSince1970
    var completionSoundObserver = CompletionSoundObserver()
    var completionNotices = CompletionNoticeState()
    lazy var completionUnreadStore = CompletionUnreadStore(path:
        ((stateDir as NSString).deletingLastPathComponent as NSString).appendingPathComponent("unread-completions.json"))
    var codexReadThreadIds: Set<String> = []
    lazy var bundledCodexTemplateIcon: NSImage? = loadBundledCodexTemplateIcon()
    let statusBitmapRenderer = StatusItemBitmapRenderer()

    let codexGreen = NSColor(srgbRed: 0.08, green: 0.72, blue: 0.48, alpha: 1)
    let codexWhite = NSColor.white
    let lightBlue = NSColor(srgbRed: 0.38, green: 0.68, blue: 1.0, alpha: 1)
    let yellow = NSColor(srgbRed: 1.0, green: 0.78, blue: 0.18, alpha: 1)
    let red = NSColor(srgbRed: 1.0, green: 0.23, blue: 0.20, alpha: 1)
    let amber = NSColor(srgbRed: 0.95, green: 0.70, blue: 0.16, alpha: 1)
    var longRunningToolIconTint: NSColor { amber }

    override init() {
        super.init()

        statusItem.autosaveName = Self.mainStatusItemAutosaveName
        LegacyPreferenceMigrator.migrateIfNeeded()
        stopLegacyStatusBar()
        _ = StateDirectoryMigrator.migrateIfNeeded(
            sourceDirectory: (NSHomeDirectory() as NSString).appendingPathComponent(".codex/statusbar/state.d"),
            targetDirectory: stateDir
        )
        completionNotices.unread = completionUnreadStore.load()

        let defaults = UserDefaults.standard
        if defaults.object(forKey: "showTimer") != nil {
            showTimer = defaults.bool(forKey: "showTimer")
        }
        if defaults.object(forKey: "showStatusText") != nil {
            showStatusText = defaults.bool(forKey: "showStatusText")
        }
        if defaults.object(forKey: "playNotificationSounds") != nil {
            playNotificationSounds = defaults.bool(forKey: "playNotificationSounds")
        }
        if let rawIconStyle = defaults.string(forKey: "iconStyle"),
           let savedIconStyle = IconStyle(rawValue: PreferenceMigrationRules.normalizedIconStyle(rawIconStyle)) {
            iconStyle = savedIconStyle
        }
        selectedPetId = defaults.string(forKey: "selectedPetId") ?? ""

        statusMenu.delegate = self
        statusItem.menu = statusMenu
        statusItem.isVisible = true
        if let button = statusItem.button {
            button.imageScaling = .scaleProportionallyDown
            button.toolTip = "Agent Status Bar"
        }

        render(state: .idle, label: "", startedAt: 0)
        cleanupSessionFilesOnStartup()

        let timer = Timer(timeInterval: pollInterval, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer
        tick()
        scheduleInitialStatusAppearanceRefresh()
        scheduleStartupHookRepair()
    }

    func scheduleInitialStatusAppearanceRefresh() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            self?.applyTitle()
        }
    }

    func menuWillOpen(_ menu: NSMenu) {
        menuIsOpen = true
    }

    func menuDidClose(_ menu: NSMenu) {
        menuIsOpen = false
        sessionMenuItems.removeAll()
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        sessionSectionItemCount = 0
        sessionMenuItems.removeAll()
        _ = reloadSessions()
        refreshThreadMetadata()
        applyArchivedThreadOverlay()
        let codexRunning = codexDesktopProcessExists()
        refreshEffectiveSessionStates(codexRunning: codexRunning)

        addSessionsSection(to: menu)

        let timerItem = NSMenuItem(title: "Show Timer", action: #selector(toggleTimer), keyEquivalent: "")
        timerItem.target = self
        timerItem.state = showTimer ? .on : .off
        menu.addItem(timerItem)

        let statusTextItem = NSMenuItem(title: "Show Status Text", action: #selector(toggleStatusText), keyEquivalent: "")
        statusTextItem.target = self
        statusTextItem.state = showStatusText ? .on : .off
        menu.addItem(statusTextItem)

        let soundsItem = NSMenuItem(title: "Notification Sounds", action: #selector(toggleNotificationSounds), keyEquivalent: "")
        soundsItem.target = self
        soundsItem.state = playNotificationSounds ? .on : .off
        menu.addItem(soundsItem)

        let hideParent = NSMenuItem(title: "Hide Idle Sessions", action: nil, keyEquivalent: "")
        let hideMenu = NSMenu()
        for (title, seconds) in [
            ("5 minutes", 300.0),
            ("15 minutes", 900.0),
            ("30 minutes", 1800.0),
            ("1 hour", 3600.0),
            ("12 hours", 12 * 3600.0),
            ("24 hours", 24 * 3600.0),
            ("7 days", SessionStateRules.sessionRetentionAfter),
        ] {
            let item = NSMenuItem(title: title, action: #selector(chooseHideIdle(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = seconds
            item.state = hideIdleAfter == seconds ? .on : .off
            hideMenu.addItem(item)
        }
        hideParent.submenu = hideMenu
        menu.addItem(hideParent)

        menu.addItem(.separator())

        let appearanceItem = NSMenuItem(title: "Appearance", action: nil, keyEquivalent: "")
        let appearanceMenu = NSMenu()
        let defaultItem = NSMenuItem(title: "Default", action: #selector(useDefaultIconStyle), keyEquivalent: "")
        defaultItem.target = self
        defaultItem.state = iconStyle == .default ? .on : .off
        appearanceMenu.addItem(defaultItem)

        if !pets.isEmpty {
            appearanceMenu.addItem(.separator())
            for pet in pets {
                let item = NSMenuItem(title: pet.displayName, action: #selector(selectPet(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = pet.id
                item.state = iconStyle == .pet && effectivePet()?.id == pet.id ? .on : .off
                appearanceMenu.addItem(item)
            }
        }
        appearanceItem.submenu = appearanceMenu
        menu.addItem(appearanceItem)

        let diagnosticsItem = NSMenuItem(title: "Diagnostics", action: nil, keyEquivalent: "")
        let diagnosticsMenu = NSMenu()
        let revealItem = NSMenuItem(title: "Reveal State Directory", action: #selector(revealStateFile), keyEquivalent: "")
        revealItem.target = self
        diagnosticsMenu.addItem(revealItem)

        let resetItem = NSMenuItem(title: "Reset Status", action: #selector(resetStatus), keyEquivalent: "")
        resetItem.target = self
        diagnosticsMenu.addItem(resetItem)
        diagnosticsItem.submenu = diagnosticsMenu
        menu.addItem(diagnosticsItem)

        let aboutItem = NSMenuItem(title: "About Agent Status Bar...", action: #selector(showAbout), keyEquivalent: "")
        aboutItem.target = self
        menu.addItem(aboutItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Quit Agent Status Bar", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
    }

    func header(_ title: String) -> NSMenuItem {
        let item = NSMenuItem()
        item.view = MenuSectionHeaderView(title: title, width: 360)
        return item
    }

    func menuSnapshots(_ visible: [Session]) -> [MenuSessionSnapshot] {
        visible.map { MenuSessionSnapshot(id: $0.id, project: $0.project, state: $0.effectiveState.rawValue,
                                         unread: completionNotices.unread[$0.id] != nil) }
    }

    func addSessionsSection(to menu: NSMenu) {
        let visible = visibleMenuSessions()
        let snapshots = menuSnapshots(visible)
        displayedSections = SessionMenuRules.sections(snapshots)
        displayedSummary = SessionMenuRules.summary(snapshots)
        var index = 0
        func insert(_ item: NSMenuItem) {
            menu.insertItem(item, at: index)
            index += 1
        }
        let summary = NSMenuItem(title: displayedSummary, action: nil, keyEquivalent: "")
        summary.isEnabled = false
        insert(summary)
        let byId = Dictionary(uniqueKeysWithValues: visible.map { ($0.id, $0) })
        var hasSessionsHeading = false
        if visible.isEmpty {
            insert(header("Sessions"))
            let empty = NSMenuItem(title: "No active agent sessions", action: nil, keyEquivalent: "")
            empty.isEnabled = false
            insert(empty)
        }
        for section in displayedSections {
            if section.title == "Needs You" && section.ids.allSatisfy({ byId[$0].map { SessionMenuRules.needsYou($0.effectiveState.rawValue) } ?? false }) {
                insert(header("Needs You"))
            } else {
                if !hasSessionsHeading { insert(header("Sessions")); hasSessionsHeading = true }
                let item = NSMenuItem()
                item.view = SessionGroupHeaderView(title: section.title, count: section.ids.count, width: 360)
                insert(item)
            }
            for id in section.ids {
                guard let session = byId[id] else { continue }
                let row = SessionRowView(id: id, width: 360)
                configureSessionRow(row, session)
                let item = NSMenuItem()
                item.view = row
                row.onClick = { [weak self, weak menu] in
                    menu?.cancelTracking()
                    self?.markCompletionRead(id)
                    if let session = self?.sessions[id] { self?.openSession(session) }
                }
                insert(item)
                sessionMenuItems.append((item, id))
            }
        }
        insert(.separator())
        sessionSectionItemCount = index
    }

    @objc func toggleTimer() {
        showTimer.toggle()
        UserDefaults.standard.set(showTimer, forKey: "showTimer")
        applyTitle()
    }

    @objc func toggleStatusText() {
        showStatusText.toggle()
        UserDefaults.standard.set(showStatusText, forKey: "showStatusText")
        applyTitle()
    }

    @objc func toggleNotificationSounds() {
        playNotificationSounds.toggle()
        UserDefaults.standard.set(playNotificationSounds, forKey: "playNotificationSounds")
    }

    @objc func chooseHideIdle(_ sender: NSMenuItem) {
        guard let seconds = sender.representedObject as? Double else { return }
        UserDefaults.standard.set(seconds, forKey: "hideIdleAfter")
    }

    @objc func useDefaultIconStyle() {
        setIconStyle(.default)
    }

    func setIconStyle(_ style: IconStyle) {
        iconStyle = style
        UserDefaults.standard.set(style.rawValue, forKey: "iconStyle")
        render(state: activeState, label: activeLabel, startedAt: activeStartedAt, iconWarning: activeIconWarning)
    }

    @objc func selectPet(_ sender: NSMenuItem) {
        guard let petId = sender.representedObject as? String else { return }
        selectedPetId = petId
        iconStyle = .pet
        UserDefaults.standard.set(petId, forKey: "selectedPetId")
        UserDefaults.standard.set(IconStyle.pet.rawValue, forKey: "iconStyle")
        render(state: activeState, label: activeLabel, startedAt: activeStartedAt, iconWarning: activeIconWarning)
    }

    @objc func revealStateFile() {
        try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
        let url = URL(fileURLWithPath: stateDir)
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    @objc func resetStatus() {
        for file in stateFileNames() {
            try? FileManager.default.removeItem(atPath: (stateDir as NSString).appendingPathComponent(file))
        }
        try? FileManager.default.removeItem(atPath: legacyStatePath)
        sessions.removeAll()
        fileMTimes.removeAll()
        legacyMTime = .distantPast
        render(state: .idle, label: "", startedAt: 0)
    }

    @objc func showAbout() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "Agent Status Bar",
            .version: "",
        ])
    }

    @objc func quit() {
        NSApp.terminate(nil)
    }

    func tick() {
        let now = Date().timeIntervalSince1970
        let previousNotices = completionNotices
        let sessionsChanged = reloadSessions()
        let activeElapsedSecond = showTimer ? currentElapsedSeconds() : nil
        let activeTimerSecondChanged = PollingRules.secondChanged(
            current: activeElapsedSecond,
            previous: lastObservedActiveElapsedSecond
        )
        lastObservedActiveElapsedSecond = activeElapsedSecond

        let menuSecond = menuIsOpen ? Int(now) : nil
        let menuTimerSecondChanged = PollingRules.secondChanged(
            current: menuSecond,
            previous: lastObservedMenuSecond
        )
        lastObservedMenuSecond = menuSecond

        let maintenanceDue = PollingRules.maintenanceIsDue(
            now: now,
            previous: lastMaintenanceTickAt,
            interval: maintenanceInterval
        )
        if maintenanceDue {
            lastMaintenanceTickAt = now
        }

        let decision = PollingRules.decision(
            sessionsChanged: sessionsChanged,
            activeTimerSecondChanged: activeTimerSecondChanged,
            menuTimerSecondChanged: menuTimerSecondChanged,
            maintenanceDue: maintenanceDue,
            menuIsOpen: menuIsOpen
        )
        if decision.shouldRefreshMetadata {
            refreshThreadMetadata()
            applyArchivedThreadOverlay()
        }
        updateCompletionNotices(now: now)
        let noticesChanged = previousNotices != completionNotices
        guard decision.shouldEvaluate || decision.shouldRefreshMetadata ||
                decision.shouldRefreshMenu || decision.shouldRunMaintenance || noticesChanged else { return }

        let codexRunning = codexDesktopProcessExists(now: now)
        if decision.shouldEvaluate || noticesChanged {
            evaluate(codexRunning: codexRunning)
        }
        if decision.shouldRunMaintenance {
            evaluateAutoExit(codexRunning: codexRunning)
        }
        if decision.shouldRefreshMenu || (menuIsOpen && noticesChanged) {
            refreshOpenMenuRows(codexRunning: codexRunning)
        }
    }

    func stateFileNames() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: stateDir)) ?? []).filter { $0.hasSuffix(".json") }
    }

    @discardableResult
    func reloadSessions() -> Bool {
        let sessionIndexChanged = refreshSessionIndex()
        let deletedThreadsChanged = refreshDeletedThreads()
        let files = stateFileNames()
        if files.isEmpty {
            let changed = loadLegacyStateIfNeeded()
            let hadMetadata = !threadMetadata.isEmpty
            threadMetadata.removeAll()
            playCompletionSoundIfNeeded()
            return changed || hadMetadata || sessionIndexChanged || deletedThreadsChanged
        }

        var changed = false
        if sessions.keys.contains("legacy-state") {
            sessions["legacy-state"] = nil
            legacyMTime = .distantPast
            changed = true
        }

        let present = Set(files)
        for key in Array(fileMTimes.keys) where !present.contains(key) {
            fileMTimes[key] = nil
            sessions[(key as NSString).deletingPathExtension] = nil
            changed = true
        }

        let fm = FileManager.default
        for file in files {
            let fullPath = (stateDir as NSString).appendingPathComponent(file)
            guard let attrs = try? fm.attributesOfItem(atPath: fullPath),
                  let mtime = attrs[.modificationDate] as? Date else { continue }
            if fileMTimes[file] == mtime { continue }
            fileMTimes[file] = mtime
            guard let data = fm.contents(atPath: fullPath),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                removeCorruptSessionFile(file)
                changed = true
                continue
            }
            let id = (file as NSString).deletingPathExtension
            sessions[id] = Session(json: object, id: id)
            changed = true
        }
        playCompletionSoundIfNeeded()
        return changed || sessionIndexChanged || deletedThreadsChanged
    }

    func notificationSnapshots() -> [String: SessionNotificationSnapshot] {
        Dictionary(uniqueKeysWithValues: sessions.filter {
            !isDeletedThread($0.value) && !isSuppressedSession($0.value)
        }.map { sessionId, session in
            (sessionId, SessionNotificationSnapshot(
                state: session.mainState.rawValue,
                timestamp: session.ts,
                turnId: session.notificationTurnId,
                completedAt: completionTimestamp(for: session)
            ))
        })
    }

    func completionTimestamp(for session: Session) -> Double {
        guard session.mainState == .done, !isDeletedThread(session), !isDisappearedClaudeSession(session) else { return 0 }
        if session.provider == "claude" {
            guard session.completionState == "completed",
                  transcriptTerminalState(session.transcript, after: session.taskStartedAt,
                                          provider: "claude", turnId: session.notificationTurnId) != .interrupted else {
                return 0
            }
            return session.completedAt
        }
        return taskTimingStore.completionTimestamp(transcript: session.transcript, turnId: session.notificationTurnId)
    }

    @discardableResult
    func refreshSessionIndex() -> Bool {
        let currentIds = sessionIndexStore.sessionIds()
        guard currentIds != indexedSessionIds else { return false }
        indexedSessionIds = currentIds
        return true
    }

    func playCompletionSoundIfNeeded() {
        if !completionSoundObserver.unconsumedKeys(notificationSnapshots(),
            observationStartedAt: notificationObservationStartedAt).isEmpty {
            // 删除与完成可能同时到达：先更新删除证据，再消费声音和未读事件。
            refreshThreadMetadata()
        }
        let newKeys = completionSoundObserver.consumeKeys(
            notificationSnapshots(),
            observationStartedAt: notificationObservationStartedAt
        )
        if !newKeys.isEmpty {
            updateCompletionNotices(newKeys: newKeys)
        }
        guard playNotificationSounds, !newKeys.isEmpty else { return }
        playSystemSound(named: "Glass")
    }

    func completionNoticeSessions() -> [CompletionNoticeSession] {
        sessions.values.map { session in
            CompletionNoticeSession(id: session.id, provider: session.provider,
                cliSessionId: session.sessionId.isEmpty ? session.id : session.sessionId,
                isCLI: surfaceTag(for: session) == "CLI", name: sessionName(for: session),
                state: session.mainState.rawValue, turnId: session.notificationTurnId,
                completedAt: completionTimestamp(for: session),
                hostSessionId: ClaudeSessionMetadataRules.normalizedHostId(session.hostSessionId) ?? session.hostSessionId)
        }
    }

    func updateCompletionNotices(newKeys: Set<String> = [], clickedId: String? = nil,
                                 now: Double = Date().timeIntervalSince1970) {
        let focusedAt = sessions.values.filter { $0.provider == "claude" }.reduce(into: [String: Double]()) { result, session in
            let host = ClaudeSessionMetadataRules.normalizedHostId(session.hostSessionId) ?? session.hostSessionId
            result[host] = max(result[host] ?? 0, claudeThreadMetadata[session.id]?.lastFocusedAt ?? 0)
        }
        let context = CompletionReadContext(
            claudeFocusedAt: focusedAt,
            latestClaudeSessionId: claudeMetadataStore.latestFocusedSessionId,
            claudeIsFrontmost: NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.anthropic.claudefordesktop",
            codexReadIds: codexReadThreadIds)
        let next = CompletionNoticeRules.update(completionNotices, sessions: completionNoticeSessions(),
            newCompletionKeys: newKeys, clickedId: clickedId, context: context, now: now)
        if next.unread != completionNotices.unread { completionUnreadStore.save(next.unread) }
        completionNotices = next
    }

    func markCompletionRead(_ id: String) {
        updateCompletionNotices(clickedId: id)
        applyTitle()
    }

    func refreshThreadMetadata() {
        let ids = sessions.values.filter { $0.provider != "claude" }
            .map { $0.sessionId.isEmpty ? $0.id : $0.sessionId }
        threadMetadata = threadMetadataStore.metadata(for: ids)
        codexReadThreadIds = threadMetadataStore.readThreadIds(for: ids)
        refreshClaudeSessionMetadata()
        refreshV2SubagentStates()
    }

    func refreshClaudeSessionMetadata(now: Double = Date().timeIntervalSince1970) {
        let references = sessions.values.filter { $0.provider == "claude" }.map {
            ClaudeSessionReference(id: $0.id, hostSessionId: $0.hostSessionId, cliSessionId: $0.sessionId)
        }
        guard !references.isEmpty else { claudeThreadMetadata = [:]; claudeMissingSince = [:]; return }
        let snapshot = claudeMetadataStore.snapshot(for: references)
        claudeMissingSince = ClaudeSessionMetadataRules.missingObservations(previous: claudeMissingSince,
            missingIds: snapshot.missingIds, directoryReadable: snapshot.directoryReadable, now: now)
        guard snapshot.directoryReadable else { return }
        claudeThreadMetadata = snapshot.metadata
        claudeDeletedSessionIds = snapshot.deletedIds
        removeDeletedSessions()
    }

    func isDisappearedClaudeSession(_ session: Session, now: Double = Date().timeIntervalSince1970) -> Bool {
        session.provider == "claude" && ClaudeSessionMetadataRules.shouldHideMissing(
            since: claudeMissingSince[session.id], now: now, state: session.effectiveState.rawValue)
    }

    @discardableResult
    func refreshDeletedThreads() -> Bool {
        let currentIds = deletedThreadStore.sessionIds()
        guard currentIds != deletedSessionIds else { return false }
        deletedSessionIds = currentIds
        removeDeletedSessions()
        return true
    }

    func removeDeletedSessions() {
        let deleted = sessions.values.filter { isDeletedThread($0) }
        let next = CompletionNoticeRules.removingSessions(Set(deleted.map(\.id)), from: completionNotices)
        if next.unread != completionNotices.unread { completionUnreadStore.save(next.unread) }
        completionNotices = next
        for session in deleted {
            removeDeadSession(session.id)
        }
        for id in deletedSessionIds where FileManager.default.fileExists(atPath: statePathForSession(id)) {
            removeDeadSession(id)
        }
    }

    func refreshV2SubagentStates() {
        taskTimingStore.retain(paths: Set(sessions.values.map(\.transcript)))
        let candidates = sessions.values.filter { $0.provider != "claude" && isActiveState($0.state) }
        let parentIds = candidates.map { $0.sessionId.isEmpty ? $0.id : $0.sessionId }
        let childrenByParent = threadMetadataStore.subagentThreads(for: parentIds)
        var activeBySessionId: [String: Double] = [:]
        var retainedPaths: Set<String> = []

        for session in candidates {
            let parentId = session.sessionId.isEmpty ? session.id : session.sessionId
            for child in childrenByParent[parentId] ?? [] where !child.rolloutPath.isEmpty {
                retainedPaths.insert(child.rolloutPath)
                let snapshot = transcriptTurnStore.snapshot(for: child.rolloutPath)
                guard snapshot.state == .running else { continue }
                activeBySessionId[session.id] = max(
                    activeBySessionId[session.id] ?? 0,
                    snapshot.timestamp
                )
            }
        }

        transcriptTurnStore.retain(paths: retainedPaths)
        activeV2SubagentStartedAt = activeBySessionId
    }

    func applyArchivedThreadOverlay() {
        for session in sessions.values where isArchivedThread(session) && isActiveState(session.state) {
            markArchivedSessionDone(session)
        }
    }

    func isArchivedThread(_ session: Session) -> Bool {
        let id = session.sessionId.isEmpty ? session.id : session.sessionId
        if session.provider == "claude" { return claudeThreadMetadata[session.id]?.isArchived == true }
        return threadMetadata[id]?.archived == true
    }

    func isDeletedThread(_ session: Session) -> Bool {
        if session.provider == "claude" { return claudeDeletedSessionIds.contains(session.id) }
        let id = session.sessionId.isEmpty ? session.id : session.sessionId
        return deletedSessionIds.contains(id)
    }

    func isActiveState(_ state: State) -> Bool {
        switch state {
        case .thinking, .tool, .compacting, .permission, .needsInput, .waiting:
            return true
        case .idle, .done:
            return false
        }
    }

    func statePathForSession(_ id: String) -> String {
        (stateDir as NSString).appendingPathComponent(id + ".json")
    }

    func markArchivedSessionDone(_ session: Session) {
        guard session.id != "legacy-state" else { return }
        let path = statePathForSession(session.id)
        guard let data = FileManager.default.contents(atPath: path),
              var object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return
        }

        let now = Date().timeIntervalSince1970
        object["state"] = State.done.rawValue
        object["label"] = "Done"
        object["tool"] = ""
        object["turnId"] = ""
        object["started"] = false
        object["startedAt"] = 0
        object["ts"] = now
        if session.provider == "claude" {
            object["taskRecord"] = nil
            object["statusFacts"] = [
                "main": ["state": "done", "label": "", "tool": "", "turnId": "", "startedAt": 0],
                "subagents": [:], "pendingUserInputs": [:],
            ] as [String: Any]
        }

        guard let output = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys]) else {
            return
        }

        let tmp = path + ".\(ProcessInfo.processInfo.processIdentifier).tmp"
        do {
            try output.write(to: URL(fileURLWithPath: tmp), options: .atomic)
            _ = try FileManager.default.replaceItemAt(URL(fileURLWithPath: path),
                                                       withItemAt: URL(fileURLWithPath: tmp),
                                                       backupItemName: nil,
                                                       options: [])
            var updated = Session(json: object, id: session.id)
            updated.effectiveState = .done
            sessions[session.id] = updated
            if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
               let mtime = attrs[.modificationDate] as? Date {
                fileMTimes[session.id + ".json"] = mtime
            }
        } catch {
            try? FileManager.default.removeItem(atPath: tmp)
        }
    }

    @discardableResult
    func loadLegacyStateIfNeeded() -> Bool {
        let fm = FileManager.default
        guard let attrs = try? fm.attributesOfItem(atPath: legacyStatePath),
              let mtime = attrs[.modificationDate] as? Date else {
            let changed = !sessions.isEmpty || !fileMTimes.isEmpty || legacyMTime != .distantPast
            sessions.removeAll()
            fileMTimes.removeAll()
            legacyMTime = .distantPast
            return changed
        }

        guard mtime != legacyMTime else { return false }
        legacyMTime = mtime
        fileMTimes.removeAll()
        sessions.removeAll()
        if let data = fm.contents(atPath: legacyStatePath),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            sessions["legacy-state"] = Session(json: object, id: "legacy-state")
        }
        return true
    }

    func evaluate(codexRunning: Bool) {
        refreshEffectiveSessionStates(codexRunning: codexRunning)
        cleanupDeadSessions()

        let displaySessions = sessions.values.filter { isDisplayableSession($0) }
        guard let lead = displaySessions.max(by: { left, right in
            let leftPriority = priority(of: left.effectiveState)
            let rightPriority = priority(of: right.effectiveState)
            return leftPriority == rightPriority ? left.ts < right.ts : leftPriority < rightPriority
        }) else {
            activeProvider = "codex"
            logRender(state: .idle, label: "", startedAt: 0)
            render(state: .idle, label: "", startedAt: 0)
            return
        }

        activeProvider = lead.provider
        let state = lead.effectiveState
        let label = statusLabel(for: lead)
        let startedAt = state == .thinking || state == .tool || state == .compacting ?
            presentationStartedAt(for: lead) : 0
        let iconWarning = isLongRunningTool(lead)

        switch state {
        case .thinking:
            logRender(state: .thinking, label: label, startedAt: startedAt)
            render(state: .thinking, label: label.isEmpty ? "Thinking" : label, startedAt: startedAt)
        case .tool:
            logRender(state: .tool, label: label, startedAt: startedAt)
            render(state: .tool, label: label.isEmpty ? "Using tool" : label, startedAt: startedAt, iconWarning: iconWarning)
        case .compacting:
            logRender(state: .compacting, label: label, startedAt: startedAt)
            render(state: .compacting, label: label.isEmpty ? "Compacting" : label, startedAt: startedAt)
        case .permission:
            logRender(state: .permission, label: label, startedAt: 0)
            render(state: .permission, label: label.isEmpty ? "Awaiting permission" : label, startedAt: 0)
        case .needsInput:
            logRender(state: .needsInput, label: label, startedAt: 0)
            render(state: .needsInput, label: label.isEmpty ? "Needs input" : label, startedAt: 0)
        case .waiting:
            logRender(state: .waiting, label: label, startedAt: 0)
            render(state: .waiting, label: label.isEmpty ? "Waiting" : label, startedAt: 0)
        case .done:
            logRender(state: .done, label: "", startedAt: 0)
            render(state: .done, label: "", startedAt: 0)
        case .idle:
            logRender(state: .idle, label: "", startedAt: 0)
            render(state: .idle, label: "", startedAt: 0)
        }
    }

    func refreshEffectiveSessionStates(codexRunning: Bool) {
        let now = Date().timeIntervalSince1970
        let claudeRunning = claudeDesktopProcessExists(now: now)
        var presentedV2Subagents: Set<String> = []
        for id in Array(sessions.keys) {
            guard var session = sessions[id] else { continue }
            let subagentTerminalState = transcriptTerminalState(
                session.subagentTranscript,
                after: session.ts
            )
            let restoreMain = SessionStateRules.shouldRestoreMainPresentation(
                activity: session.activity,
                activeSubagentKey: session.activeSubagentKey,
                transcriptSubagentKey: session.subagentTranscriptKey,
                subagentTerminalState: subagentTerminalState
            )
            if restoreMain {
                session.label = session.mainLabel
                session.tool = session.mainTool
                session.startedAt = session.mainStartedAt
            }
            let derivedState = effectiveState(
                for: session,
                state: restoreMain ? session.mainState : session.state,
                now: now,
                codexRunning: codexRunning,
                claudeRunning: claudeRunning
            )
            if SessionStateRules.shouldPresentV2Subagent(
                activity: session.activity,
                state: derivedState.rawValue,
                hasActiveV2Subagent: activeV2SubagentStartedAt[id] != nil
            ) {
                session.effectiveState = .thinking
                presentedV2Subagents.insert(id)
            } else {
                session.effectiveState = derivedState
            }
            sessions[id] = session
        }
        v2SubagentPresentedSessionIds = presentedV2Subagents
    }

    func cleanupSessionFilesOnStartup() {
        try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
        let now = Date().timeIntervalSince1970
        let fm = FileManager.default
        for file in stateFileNames() {
            let fullPath = (stateDir as NSString).appendingPathComponent(file)
            guard let data = fm.contents(atPath: fullPath),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                removeCorruptSessionFile(file)
                continue
            }
            let session = Session(json: object, id: (file as NSString).deletingPathExtension)
            if shouldRemoveSession(session, now: now) {
                removeDeadSession(session.id)
                continue
            }
        }
    }

    func cleanupDeadSessions() {
        let now = Date().timeIntervalSince1970
        for session in sessions.values {
            if shouldRemoveSession(session, now: now) {
                removeDeadSession(session.id)
            }
        }
    }

    func shouldRemoveSession(_ session: Session, now: Double) -> Bool {
        return SessionStateRules.shouldRemoveSession(
            ts: session.ts,
            now: now
        )
    }

    func removeCorruptSessionFile(_ file: String) {
        try? FileManager.default.removeItem(atPath: (stateDir as NSString).appendingPathComponent(file))
        fileMTimes[file] = nil
        sessions[(file as NSString).deletingPathExtension] = nil
    }

    func removeDeadSession(_ id: String) {
        try? FileManager.default.removeItem(atPath: (stateDir as NSString).appendingPathComponent(id + ".json"))
        sessions[id] = nil
        fileMTimes[id + ".json"] = nil
    }

    func visibleMenuSessions() -> [Session] {
        let now = Date().timeIntervalSince1970
        let ordered = sessions.values.filter { isDisplayableSession($0) }.sorted { left, right in
            let leftPriority = priority(of: left.effectiveState)
            let rightPriority = priority(of: right.effectiveState)
            return leftPriority == rightPriority ? left.ts > right.ts : leftPriority > rightPriority
        }

        let filtered = ordered.filter { session in
            if isHiddenSideChatMenuSession(session, now: now) {
                return false
            }
            return !SessionStateRules.shouldHideSession(
                effectiveState: session.effectiveState.rawValue,
                ts: session.ts,
                now: now,
                visibilityAfter: hideIdleAfter
            )
        }
        return filtered
    }

    func isDisplayableSession(_ session: Session) -> Bool {
        !isDeletedThread(session) &&
            !isDisappearedClaudeSession(session) &&
            !isArchivedThread(session) &&
            session.sessionKind != "commit-message" &&
            !isSuppressedSession(session)
    }

    func isSuppressedSession(_ session: Session) -> Bool {
        let id = session.sessionId.isEmpty ? session.id : session.sessionId
        return SessionVisibilityRules.shouldSuppress(
            transcript: session.transcript,
            isInSessionIndex: indexedSessionIds.contains(id),
            provider: session.provider,
            hostSessionId: session.hostSessionId
        )
    }

    func isHiddenSideChatMenuSession(_ session: Session, now: Double) -> Bool {
        isSideChatSession(session) &&
            isRestingMenuState(session) &&
            session.ts > 0 &&
            now - session.ts > sideChatRestingMenuHideAfter
    }

    func isSideChatSession(_ session: Session) -> Bool {
        session.provider != "claude" &&
            session.threadName.trimmingCharacters(in: .whitespacesAndNewlines) == "Side Chat"
    }

    func isRestingMenuState(_ session: Session) -> Bool {
        priority(of: session.effectiveState) == 0
    }

    func refreshOpenMenuRows(codexRunning: Bool) {
        refreshEffectiveSessionStates(codexRunning: codexRunning)
        let snapshots = menuSnapshots(visibleMenuSessions())
        if SessionMenuRules.sections(snapshots) != displayedSections || SessionMenuRules.summary(snapshots) != displayedSummary {
            for _ in 0..<sessionSectionItemCount where statusMenu.numberOfItems > 0 { statusMenu.removeItem(at: 0) }
            sessionMenuItems.removeAll()
            addSessionsSection(to: statusMenu)
        }
        for (item, id) in sessionMenuItems {
            guard let session = sessions[id], let row = item.view as? SessionRowView else { continue }
            configureSessionRow(row, session)
        }
    }

    func configureSessionRow(_ row: SessionRowView, _ session: Session) {
        row.configure(name: sessionName(for: session), timer: sessionTimer(for: session),
                      provider: session.provider, sourceIcon: applicationIcons.image(provider: session.provider),
                      status: SessionMenuRules.status(state: session.effectiveState.rawValue, label: statusLabel(for: session),
                                                     unread: completionNotices.unread[session.id] != nil),
                      isCLI: surfaceTag(for: session) == "CLI", unread: completionNotices.unread[session.id] != nil)
    }

    func sessionName(for session: Session) -> String {
        if session.provider == "claude", let metadata = claudeThreadMetadata[session.id] {
            let title = metadata.displayTitle(fallback: session.threadName)
            return title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? defaultThreadName : title
        }
        let threadName = session.threadName.trimmingCharacters(in: .whitespacesAndNewlines)
        return threadName.isEmpty ? defaultThreadName : threadName
    }

    func sessionTimer(for session: Session) -> String? {
        let startedAt = presentationStartedAt(for: session)
        guard (session.effectiveState == .thinking || session.effectiveState == .tool || session.effectiveState == .compacting), startedAt > 0 else {
            return nil
        }
        return elapsed(max(0, Int(Date().timeIntervalSince1970 - startedAt)))
    }

    func isLongRunningTool(_ session: Session, now: Double = Date().timeIntervalSince1970) -> Bool {
        SessionStateRules.isLongRunningTool(state: session.effectiveState.rawValue, ts: session.ts, now: now)
    }

    func surfaceTag(for session: Session) -> String {
        SessionMenuRules.surfaceTag(provider: session.provider, desktop: isDesktopSession(session),
            cli: session.entrypoint == "cli" || !session.termProgram.isEmpty || session.focusTarget.kind == "app")
    }

    func elapsed(_ seconds: Int) -> String {
        let minutes = seconds / 60
        let rest = seconds % 60
        return minutes > 0 ? "\(minutes)m \(rest)s" : "\(rest)s"
    }

    func openSession(_ session: Session) {
        if session.provider == "claude" {
            refreshClaudeSessionMetadata()
            guard !isDeletedThread(session), !isDisappearedClaudeSession(session) else { return }
            guard let url = SessionVisibilityRules.claudeThreadURL(hostSessionId: session.hostSessionId) else { return }
            NSWorkspace.shared.open(url)
            return
        }
        let threadId = session.sessionId.isEmpty ? session.id : session.sessionId
        guard !isDeletedThread(session),
              UUID(uuidString: threadId) != nil,
              threadMetadataStore.containsThread(threadId),
              let url = URL(string: "codex://threads/\(threadId)") else { return }
        NSWorkspace.shared.open(url)
    }

    func isDesktopSession(_ session: Session) -> Bool {
        if session.provider == "claude" { return true }
        if session.focusTarget.kind == "bundle" || session.focusTarget.kind == "url" {
            return true
        }
        let surface = session.entrypoint.lowercased()
        if surface == "codex-desktop" || surface == "desktop" || surface == "app" {
            return true
        }
        return isCodexDesktopProcess(pid: session.pid)
    }

    func isCodexDesktopProcess(pid: Int32) -> Bool {
        guard pid > 0 else { return false }
        var cache = desktopSessionProcessCaches[pid] ?? TimedBooleanCache()
        let result = cache.resolve(
            now: Date().timeIntervalSince1970,
            ttl: maintenanceInterval
        ) { [unowned self] in
            let command = self.processCommand(pid: pid)
            return SessionStateRules.isDesktopHostCommand(command)
        }
        desktopSessionProcessCaches[pid] = cache
        return result
    }

    func processCommand(pid: Int32) -> String {
        guard pid > 0 else { return "" }
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-p", String(pid), "-o", "command="]
        process.standardOutput = pipe
        process.standardError = Pipe()
        do {
            try process.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        } catch {
            return ""
        }
    }

    func stopLegacyStatusBar() {
        for app in NSWorkspace.shared.runningApplications where LegacyApplicationRules.shouldTerminate(
            bundleIdentifier: app.bundleIdentifier ?? "", appName: app.bundleURL?.lastPathComponent ?? "",
            executableName: app.executableURL?.lastPathComponent ?? "", pid: app.processIdentifier,
            currentPid: ProcessInfo.processInfo.processIdentifier
        ) { app.terminate() }
    }

    func scheduleStartupHookRepair() {
        guard RuntimeEnvironment.value("DISABLE_SELF_REPAIR") != "1" else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            self?.runHookInstaller()
        }
    }

    func installerPath() -> String {
        (Bundle.main.resourcePath ?? "").appending("/install-agent-statusbar.js")
    }

    func runHookInstaller() {
        let installer = installerPath()
        guard FileManager.default.fileExists(atPath: installer),
              let node = nodePathForInstaller() else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [installer, "--app-path", Bundle.main.bundlePath]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        if (try? process.run()) != nil {
            process.waitUntilExit()
        }
    }

    func nodePathForInstaller() -> String? {
        let env = ProcessInfo.processInfo.environment
        var candidates: [String] = []
        if let volta = env["VOLTA_HOME"] {
            candidates.append((volta as NSString).appendingPathComponent("bin/node"))
        }
        candidates.append((NSHomeDirectory() as NSString).appendingPathComponent(".volta/bin/node"))
        if let asdf = env["ASDF_DIR"] {
            candidates.append((asdf as NSString).appendingPathComponent("shims/node"))
        }
        candidates.append((NSHomeDirectory() as NSString).appendingPathComponent(".asdf/shims/node"))
        candidates.append(contentsOf: nvmNodeCandidates())
        candidates.append("/opt/homebrew/bin/node")
        candidates.append("/usr/local/bin/node")
        candidates.append("/usr/bin/node")
        for candidate in candidates where FileManager.default.isExecutableFile(atPath: candidate) {
            return candidate
        }
        return pathFromEnv("node")
    }

    func nvmNodeCandidates() -> [String] {
        let versionsDir = (NSHomeDirectory() as NSString).appendingPathComponent(".nvm/versions/node")
        guard let versions = try? FileManager.default.contentsOfDirectory(atPath: versionsDir) else { return [] }
        return versions.sorted().reversed().map {
            ((versionsDir as NSString).appendingPathComponent($0) as NSString).appendingPathComponent("bin/node")
        }
    }

    func pathFromEnv(_ executable: String) -> String? {
        for dir in (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":") {
            let candidate = (String(dir) as NSString).appendingPathComponent(executable)
            if FileManager.default.isExecutableFile(atPath: candidate) {
                return candidate
            }
        }
        return nil
    }

    func pidAlive(_ pid: Int32) -> Bool {
        guard pid > 0 else { return false }
        return kill(pid, 0) == 0 || errno == EPERM
    }

    func hasLiveSession() -> Bool {
        sessions.values.contains { session in
            if isArchivedThread(session) {
                return false
            }
            if [.permission, .needsInput, .tool, .thinking, .compacting, .waiting].contains(session.effectiveState) {
                return true
            }
            return !isDesktopSession(session) && session.pid > 0 && pidAlive(session.pid)
        }
    }

    func codexDesktopProcessExists(now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        var cache = codexDesktopProcessCache
        let result = cache.resolve(now: now, ttl: maintenanceInterval) { [unowned self] in
            self.detectCodexDesktopProcess()
        }
        codexDesktopProcessCache = cache
        return result
    }

    func detectCodexDesktopProcess() -> Bool {
        NSWorkspace.shared.runningApplications.contains { application in
            SessionStateRules.isCodexDesktopApplication(
                bundleIdentifier: application.bundleIdentifier ?? "",
                bundlePath: application.bundleURL?.path ?? "",
                localizedName: application.localizedName ?? ""
            )
        }
    }

    func claudeDesktopProcessExists(now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        var cache = claudeDesktopProcessCache
        let result = cache.resolve(now: now, ttl: maintenanceInterval) {
            NSWorkspace.shared.runningApplications.contains {
                !$0.isTerminated && SessionStateRules.isClaudeDesktopApplication(bundleIdentifier: $0.bundleIdentifier ?? "")
            }
        }
        claudeDesktopProcessCache = cache
        return result
    }

    func evaluateAutoExit(codexRunning: Bool) {
        guard RuntimeEnvironment.value("DISABLE_AUTO_EXIT") != "1" else { return }
        if SessionStateRules.shouldKeepRunning(
            codexRunning: codexRunning, claudeRunning: claudeDesktopProcessExists(), hasLiveSession: hasLiveSession()
        ) {
            notNeededSince = nil
            return
        }

        let now = Date()
        if notNeededSince == nil {
            notNeededSince = now
            return
        }
        if let since = notNeededSince, now.timeIntervalSince(since) > autoExitDelay {
            NSApp.terminate(nil)
        }
    }

    func effectiveState(for session: Session, now: Double, codexRunning: Bool) -> State {
        effectiveState(for: session, state: session.state, now: now, codexRunning: codexRunning,
                       claudeRunning: claudeDesktopProcessExists())
    }

    func effectiveState(
        for session: Session,
        state: State,
        now: Double,
        codexRunning: Bool,
        claudeRunning: Bool = false
    ) -> State {
        let isDesktop = isDesktopSession(session)
        let hasLivePid = !isDesktop && session.pid > 0 && pidAlive(session.pid)
        let terminalState = transcriptTerminalState(
            session.transcript, after: session.ts, provider: session.provider, turnId: session.mainTurnId
        )
        if session.provider == "claude", terminalState == .interrupted {
            clearInterruptedClaudeTools(session)
        }
        let state = SessionStateRules.effectiveState(SessionStateRuleInput(
            state: state.rawValue,
            startedAt: session.startedAt,
            ts: session.ts,
            isDesktop: isDesktop,
            codexRunning: codexRunning,
            hasLivePid: hasLivePid,
            transcriptTerminalState: terminalState,
            now: now,
            provider: session.provider,
            claudeRunning: claudeRunning
        ))
        return State(rawValue: state) ?? session.state
    }

    func clearInterruptedClaudeTools(_ session: Session) {
        guard session.provider == "claude" else { return }
        let path = statePathForSession(session.id)
        let lockPath = path + ".lock"
        let descriptor = Darwin.open(lockPath, O_WRONLY | O_CREAT | O_EXCL, mode_t(0o600))
        guard descriptor >= 0 else { return }
        let lock = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer {
            try? lock.close()
            try? FileManager.default.removeItem(atPath: lockPath)
        }
        // 与 hook 进程共享锁；只清理读取快照对应的状态，避免覆盖新任务。
        guard (try? lock.write(contentsOf: Data(String(ProcessInfo.processInfo.processIdentifier).utf8))) != nil,
              let data = FileManager.default.contents(atPath: path),
              var object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              object["provider"] as? String == "claude",
              (object["ts"] as? NSNumber)?.doubleValue == session.ts,
              var facts = object["statusFacts"] as? [String: Any],
              let main = facts["main"] as? [String: Any], main["turnId"] as? String == session.mainTurnId,
              let tools = facts["runningMainTools"] as? [String: Any], !tools.isEmpty else { return }
        facts["runningMainTools"] = [:] as [String: Any]
        object["statusFacts"] = facts
        guard let output = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys]),
              (try? output.write(to: URL(fileURLWithPath: path), options: .atomic)) != nil else { return }
        if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
           let mtime = attrs[.modificationDate] as? Date {
            fileMTimes[session.id + ".json"] = mtime
        }
    }

    func transcriptTerminalState(
        _ path: String, after stateTimestamp: Double, provider: String = "codex", turnId: String = ""
    ) -> TranscriptTerminalState {
        guard !path.isEmpty, let tail = transcriptTail(ofFileAt: path) else { return .none }
        return TranscriptStateRules.terminalState(in: tail, after: stateTimestamp, provider: provider, turnId: turnId)
    }

    func transcriptTail(ofFileAt path: String) -> String? {
        guard let handle = FileHandle(forReadingAtPath: path) else { return nil }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        let chunk: UInt64 = 64 * 1024
        try? handle.seek(toOffset: size > chunk ? size - chunk : 0)
        guard let data = try? handle.readToEnd() else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func priority(of state: State) -> Int {
        SessionStateRules.presentationPriority(for: state.rawValue)
    }

    func statusLabel(for session: Session) -> String {
        if v2SubagentPresentedSessionIds.contains(session.id) {
            return normalizedStatusLabel("Subagent running")
        }
        let label: String
        switch session.effectiveState {
        case .thinking:
            label = session.label.isEmpty ? "Thinking" : session.label
        case .tool:
            label = session.label.isEmpty ? "Using tool" : session.label
        case .compacting:
            label = session.label.isEmpty ? "Compacting" : session.label
        case .permission:
            label = session.label.isEmpty ? "Awaiting permission" : session.label
        case .needsInput:
            label = session.label.isEmpty ? "Needs input" : session.label
        case .waiting:
            label = session.label.isEmpty ? "Waiting" : session.label
        case .idle, .done:
            label = ""
        }
        return normalizedStatusLabel(label)
    }

    func presentationStartedAt(for session: Session) -> Double {
        if session.provider == "claude" {
            if session.taskStartedAt > 0 { return session.taskStartedAt }
            return session.mainStartedAt > 0 ? session.mainStartedAt : session.startedAt
        }
        if let start = taskTimingStore.startedAt(transcript: session.transcript, turnId: session.mainTurnId) {
            return start
        }
        if session.mainStartedAt > 0 { return session.mainStartedAt }
        return session.startedAt
    }

    func normalizedStatusLabel(_ label: String) -> String {
        switch label {
        case "Running command":
            return "Running cmd"
        case "Browsing web":
            return "Browsing"
        case "Searching web":
            return "Web search"
        case "Subagent running":
            return "Subagent"
        case "Subagent awaiting permission":
            return "Subagent permission"
        default:
            return label
        }
    }

    func logRender(state: State, label: String, startedAt: Double) {
        let signature = "\(state.rawValue)|\(label)|\(Int(startedAt))"
        guard signature != lastLoggedSignature else { return }
        lastLoggedSignature = signature
        let dir = RuntimeEnvironment.dataRoot()
        let path = (dir as NSString).appendingPathComponent("app.log")
        let line = "\(ISO8601DateFormatter().string(from: Date())) render state=\(state.rawValue) label=\(label) startedAt=\(Int(startedAt)) stateDir=\(stateDir) legacyStatePath=\(legacyStatePath)\n"
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if let data = line.data(using: .utf8) {
            if FileManager.default.fileExists(atPath: path),
               let handle = FileHandle(forWritingAtPath: path) {
                _ = try? handle.seekToEnd()
                try? handle.write(contentsOf: data)
                try? handle.close()
            } else {
                try? data.write(to: URL(fileURLWithPath: path))
            }
        }
    }

    func render(state: State, label: String, startedAt: Double, iconWarning: Bool = false) {
        playSoundIfNeeded(for: state)
        activeState = state
        activeLabel = label
        activeStartedAt = startedAt
        activeIconWarning = iconWarning

        frameIndex = 0
        applyTitle()
    }

    func playSoundIfNeeded(for state: State) {
        guard state != lastSoundState else { return }
        lastSoundState = state
        guard playNotificationSounds else { return }

        switch state {
        case .permission:
            playSystemSound(named: "Ping")
        case .idle, .done, .thinking, .tool, .compacting, .needsInput, .waiting:
            return
        }
    }

    func playSystemSound(named name: String) {
        NSSound(named: NSSound.Name(name))?.play()
    }

    func applyTitle() {
        guard let button = statusItem.button else { return }
        if let banner = CompletionNoticeRules.visibleBanner(completionNotices,
            visibleStates: sessions.values.filter { isDisplayableSession($0) }.map { $0.effectiveState.rawValue },
            now: Date().timeIntervalSince1970) {
            applyCompletionBanner(banner, to: button)
            return
        }
        button.toolTip = "Agent Status Bar"
        guard activeState != .idle && activeState != .done else {
            applyIconOnlyStatus(to: button)
            return
        }

        let timer = currentStatusTimer()
        if !showStatusText && !showTimer {
            applyIconOnlyStatus(to: button)
            return
        }

        let label = showStatusText ? activeLabel : ""
        let displayedTimer = showTimer ? timer : ""
        let layout = statusTitleLayout(label: label, timer: displayedTimer)
        let height = max(button.bounds.height, NSStatusItem.squareLength)
        let appearanceName = button.effectiveAppearance.name.rawValue
        let content = StatusItemBitmapContent(
            size: NSSize(width: layout.itemWidth, height: height),
            icon: icon(for: activeState, frame: frameIndex),
            iconRect: NSRect(x: statusIconLeftInset,
                             y: (height - statusIconWidth) / 2,
                             width: statusIconWidth,
                             height: statusIconWidth),
            label: label,
            labelRect: NSRect(x: layout.textX,
                              y: statusVerticalInset,
                              width: layout.textWidth,
                              height: height - statusVerticalInset * 2),
            timer: displayedTimer,
            timerRect: NSRect(x: layout.timerX,
                              y: statusVerticalInset,
                              width: layout.timerWidth,
                              height: height - statusVerticalInset * 2),
            font: statusTitleFont(),
            textColor: .labelColor
        )
        let cacheKey = [
            activeState.rawValue,
            activeProvider,
            label,
            displayedTimer,
            String(Int(layout.itemWidth)),
            String(Int(height)),
            iconStyle.rawValue,
            selectedPetId,
            activeIconWarning ? "warning" : "normal",
            appearanceName,
        ].joined(separator: "|")

        statusItem.length = layout.itemWidth
        button.title = ""
        button.attributedTitle = NSAttributedString(string: "")
        button.effectiveAppearance.performAsCurrentDrawingAppearance {
            button.image = statusBitmapRenderer.image(cacheKey: cacheKey, content: content)
        }
        button.imagePosition = .imageOnly
        button.imageScaling = .scaleNone
        applyAccessibility(to: button, label: label, timer: displayedTimer)
    }

    func applyIconOnlyStatus(to button: NSStatusBarButton) {
        statusItem.length = NSStatusItem.squareLength
        button.title = ""
        button.attributedTitle = NSAttributedString(string: "")
        button.image = icon(for: activeState, frame: frameIndex)
        button.imagePosition = .imageOnly
        button.imageScaling = .scaleProportionallyDown
        applyAccessibility(to: button, label: "", timer: "")
    }

    func applyCompletionBanner(_ banner: CompletionNoticeBanner, to button: NSStatusBarButton) {
        let layout = statusTitleLayout(label: banner.label, timer: "")
        let height = max(button.bounds.height, NSStatusItem.squareLength)
        let sourceIcon = applicationIcons.image(provider: banner.provider) ??
            NSImage(systemSymbolName: "app", accessibilityDescription: banner.provider) ?? NSImage(size: NSSize(width: 16, height: 16))
        let content = StatusItemBitmapContent(size: NSSize(width: layout.itemWidth, height: height), icon: sourceIcon,
            iconRect: NSRect(x: statusIconLeftInset, y: (height - statusIconWidth) / 2, width: statusIconWidth, height: statusIconWidth),
            label: banner.label, labelRect: NSRect(x: layout.textX, y: 0, width: layout.textWidth, height: height),
            timer: "", timerRect: .zero, font: statusTitleFont(), textColor: .labelColor)
        statusItem.length = layout.itemWidth
        button.title = ""
        button.attributedTitle = NSAttributedString(string: "")
        button.effectiveAppearance.performAsCurrentDrawingAppearance {
            button.image = statusBitmapRenderer.image(cacheKey: "completion|\(banner.provider)|\(banner.label)|\(button.effectiveAppearance.name.rawValue)", content: content)
        }
        button.imagePosition = .imageOnly
        button.imageScaling = .scaleNone
        button.toolTip = banner.name + " — Done"
        applyAccessibility(to: button, label: banner.label, timer: "")
    }

    func applyAccessibility(to button: NSStatusBarButton, label: String, timer: String) {
        let stateLabel = label.isEmpty ? activeState.rawValue.capitalized : label
        let value = timer.isEmpty ? stateLabel : "\(stateLabel), \(timer)"
        button.setAccessibilityLabel("Agent Status Bar")
        button.setAccessibilityValue(value)
    }

    struct StatusTitleLayout {
        let itemWidth: CGFloat
        let textX: CGFloat
        let textWidth: CGFloat
        let timerX: CGFloat
        let timerWidth: CGFloat
    }

    func statusTitleLayout(label: String, timer: String) -> StatusTitleLayout {
        let hasText = !label.isEmpty
        let hasTimer = !timer.isEmpty
        let iconX = statusIconLeftInset
        let iconRight = iconX + statusIconWidth
        let textX = iconRight + (hasText ? statusIconTextGap : 0)
        let textWidth = hasText ? ceil(measuredTextWidth(label)) : 0
        let timerGap = hasText ? statusTextTimerGap : statusIconTimerGap
        let timerX = hasTimer ? (hasText ? textX + textWidth + timerGap : iconRight + timerGap) : 0
        let timerWidth = hasTimer ? ceil(measuredTextWidth(timer)) + statusTimerSafetyPadding : 0
        let contentRight: CGFloat

        if hasTimer {
            contentRight = timerX + timerWidth
        } else if hasText {
            contentRight = textX + textWidth
        } else {
            contentRight = iconRight
        }

        let itemWidth = contentRight + statusIconLeftInset
        return StatusTitleLayout(itemWidth: itemWidth,
                                 textX: textX,
                                 textWidth: textWidth,
                                 timerX: timerX,
                                 timerWidth: timerWidth)
    }

    func statusTitleFont() -> NSFont {
        NSFont.monospacedDigitSystemFont(ofSize: 0, weight: .regular)
    }

    func statusTitleAttributes() -> [NSAttributedString.Key: Any] {
        [
            .font: statusTitleFont(),
        ]
    }

    func measuredTextWidth(_ text: String) -> CGFloat {
        (text as NSString).size(withAttributes: statusTitleAttributes()).width
    }

    func currentStatusTimer() -> String {
        guard let seconds = currentElapsedSeconds() else { return "" }
        return elapsed(seconds)
    }

    func currentElapsedSeconds() -> Int? {
        guard activeStartedAt > 0 else { return nil }
        return max(0, Int(Date().timeIntervalSince1970 - activeStartedAt))
    }

    func icon(for state: State, frame: Int) -> NSImage {
        let color: NSColor
        switch state {
        case .permission:
            color = red
        case .tool where activeIconWarning:
            color = longRunningToolIconTint
        case .tool:
            color = lightBlue
        case .compacting, .needsInput, .waiting:
            color = yellow
        case .thinking:
            color = codexGreen
        case .idle, .done:
            color = codexWhite
        }

        let petImage = iconStyle == .pet ? effectivePet().flatMap { self.petImage(for: $0) } : nil
        let source = SessionMenuRules.menuBarIcon(provider: activeProvider, style: iconStyle.rawValue, hasPet: petImage != nil)
        if source == "pet", let petImage {
            return petIcon(source: petImage, state: state, frame: frame)
        }
        let image: NSImage
        if source == "neutralClaude",
           let templateIcon = NSImage(systemSymbolName: "sparkle", accessibilityDescription: "Claude") {
            templateIcon.isTemplate = true
            image = tintedAppIcon(source: templateIcon, color: color, state: state, frame: frame)
        } else if let templateIcon = bundledCodexTemplateIcon {
            image = tintedAppIcon(source: templateIcon, color: color, state: state, frame: frame)
        } else {
            image = codexIcon(color: color, state: state, frame: frame)
        }
        switch state {
        case .permission:
            return iconWithStatusDot(image, color: red)
        case .needsInput:
            return iconWithStatusDot(image, color: yellow)
        case .idle, .done, .thinking, .tool, .compacting, .waiting:
            return image
        }
    }

    func iconWithStatusDot(_ source: NSImage, color: NSColor) -> NSImage {
        let size: CGFloat = 18
        let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { _ in
            source.draw(in: NSRect(x: 0, y: 0, width: size, height: size),
                        from: .zero,
                        operation: .sourceOver,
                        fraction: 1)
            let outer = NSRect(x: size - 7, y: size - 7, width: 6, height: 6)
            NSColor.white.withAlphaComponent(0.92).setFill()
            NSBezierPath(ovalIn: outer).fill()
            color.setFill()
            NSBezierPath(ovalIn: outer.insetBy(dx: 1, dy: 1)).fill()
            return true
        }
        image.isTemplate = false
        return image
    }

    func loadBundledCodexTemplateIcon() -> NSImage? {
        guard let resourcePath = Bundle.main.resourcePath else { return nil }
        let candidates = [
            (resourcePath as NSString).appendingPathComponent("codexTemplate@2x.png"),
            (resourcePath as NSString).appendingPathComponent("codexTemplate.png"),
        ]

        for path in candidates where FileManager.default.fileExists(atPath: path) {
            if let image = NSImage(contentsOfFile: path) {
                image.size = NSSize(width: 18, height: 18)
                image.isTemplate = true
                return image
            }
        }
        return nil
    }

    func tintedAppIcon(source: NSImage, color: NSColor, state: State, frame: Int) -> NSImage {
        let size: CGFloat = 18
        let active = state == .thinking || state == .tool || state == .compacting
        let pulseScale = active ? 0.94 + 0.06 * pulse(frame: frame, index: 0) : 1
        let drawSize = size * pulseScale
        let origin = (size - drawSize) / 2
        let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { _ in
            let rect = NSRect(x: origin, y: origin, width: drawSize, height: drawSize)
            source.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1)
            color.withAlphaComponent(active ? 0.92 : 1).setFill()
            rect.fill(using: .sourceAtop)
            return true
        }
        image.isTemplate = false
        return image
    }

    func loadPets() -> [PetInfo] {
        let petsDir = (NSHomeDirectory() as NSString).appendingPathComponent(".codex/pets")
        guard let entries = try? FileManager.default.contentsOfDirectory(atPath: petsDir) else { return [] }

        var byId: [String: PetInfo] = [:]
        for entry in entries.sorted() {
            let dir = (petsDir as NSString).appendingPathComponent(entry)
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: dir, isDirectory: &isDir), isDir.boolValue else { continue }
            let manifestPath = (dir as NSString).appendingPathComponent("pet.json")
            guard let data = FileManager.default.contents(atPath: manifestPath),
                  let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let id = manifest["id"] as? String,
                  let displayName = manifest["displayName"] as? String else { continue }
            let spritesheetName = manifest["spritesheetPath"] as? String ?? "spritesheet.webp"
            let spritesheetPath = (dir as NSString).appendingPathComponent(spritesheetName)
            guard FileManager.default.fileExists(atPath: spritesheetPath) else { continue }
            byId[id] = PetInfo(id: id, displayName: displayName, spritesheetPath: spritesheetPath)
        }

        return byId.values.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
    }

    func effectivePet() -> PetInfo? {
        if let selected = pets.first(where: { $0.id == selectedPetId }) {
            return selected
        }
        return pets.first
    }

    func petImage(for pet: PetInfo) -> NSImage? {
        if let cached = petImageCache[pet.id] {
            return cached
        }
        guard let image = NSImage(contentsOfFile: pet.spritesheetPath) else { return nil }
        petImageCache[pet.id] = image
        return image
    }

    func petIcon(source: NSImage, state: State, frame: Int) -> NSImage {
        let size: CGFloat = 18
        let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { _ in
            let animation = self.petAnimation(for: state)
            let cellWidth: CGFloat = 192
            let cellHeight: CGFloat = 208
            let column = frame % animation.frames
            let row = animation.row
            let sourceY = max(0, source.size.height - CGFloat(row + 1) * cellHeight)
            let sourceRect = NSRect(
                x: CGFloat(column) * cellWidth,
                y: sourceY,
                width: cellWidth,
                height: cellHeight
            )
            let drawHeight: CGFloat = self.shouldAnimate(state: state) ? 18 : 17
            let drawWidth = drawHeight * (cellWidth / cellHeight)
            let originX = (size - drawWidth) / 2
            let originY = (size - drawHeight) / 2
            source.draw(
                in: NSRect(x: originX, y: originY, width: drawWidth, height: drawHeight),
                from: sourceRect,
                operation: .sourceOver,
                fraction: 1
            )
            if state == .permission {
                self.amber.setFill()
                NSBezierPath(ovalIn: NSRect(x: size - 5.5, y: size - 5.5, width: 5, height: 5)).fill()
            }
            return true
        }
        image.isTemplate = false
        return image
    }

    func shouldAnimate(state: State) -> Bool {
        switch state {
        case .thinking, .tool, .compacting:
            return true
        case .permission, .needsInput, .waiting:
            return iconStyle == .pet
        case .idle, .done:
            return false
        }
    }

    func petAnimation(for state: State) -> PetAnimation {
        switch state {
        case .thinking:
            return PetAnimation(row: 8, frames: 6)
        case .tool, .compacting:
            return PetAnimation(row: 7, frames: 6)
        case .permission, .needsInput, .waiting:
            return PetAnimation(row: 6, frames: 6)
        case .idle, .done:
            return PetAnimation(row: 0, frames: 6)
        }
    }

    func codexIcon(color: NSColor?, state: State, frame: Int) -> NSImage {
        let size: CGFloat = 18
        let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { rect in
            let drawColor = color ?? NSColor.labelColor
            let active = state == .thinking || state == .tool || state == .compacting
            let center = NSPoint(x: rect.midX, y: rect.midY)
            let phase = CGFloat(active ? frame % 12 : 0)
            let rotation = active ? phase * (.pi / 18) : 0
            let core = NSBezierPath()
            let radius: CGFloat = 2.05
            core.appendOval(in: NSRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
            drawColor.withAlphaComponent(active ? 0.55 : 0.72).setFill()
            core.fill()

            for index in 0..<6 {
                let angle = CGFloat(index) * (.pi / 3) + rotation
                let alpha = active ? (0.42 + 0.58 * self.pulse(frame: frame, index: index)) : 0.92
                let arm = self.knotArm(center: center, angle: angle)
                drawColor.withAlphaComponent(alpha).setStroke()
                arm.lineCapStyle = .round
                arm.lineJoinStyle = .round
                arm.lineWidth = 2.35
                arm.stroke()
            }
            return true
        }
        image.isTemplate = color == nil
        return image
    }

    func pulse(frame: Int, index: Int) -> CGFloat {
        let offset = CGFloat((frame + index * 2) % 12) / 11
        return 0.5 - 0.5 * cos(offset * 2 * .pi)
    }

    func knotArm(center: NSPoint, angle: CGFloat) -> NSBezierPath {
        let path = NSBezierPath()
        let inner: CGFloat = 2.55
        let outer: CGFloat = 7.25
        let tangent: CGFloat = 2.8
        let start = point(center: center, angle: angle - 0.52, radius: inner)
        let c1 = point(center: center, angle: angle - 0.22, radius: tangent + 2.6)
        let c2 = point(center: center, angle: angle + 0.20, radius: outer)
        let end = point(center: center, angle: angle + 0.52, radius: outer - 0.55)
        path.move(to: start)
        path.curve(to: end, controlPoint1: c1, controlPoint2: c2)
        return path
    }

    func point(center: NSPoint, angle: CGFloat, radius: CGFloat) -> NSPoint {
        NSPoint(x: center.x + cos(angle) * radius, y: center.y + sin(angle) * radius)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = StatusController()
app.run()
