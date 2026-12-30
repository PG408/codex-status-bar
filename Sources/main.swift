import Cocoa
import Darwin

final class StatusController: NSObject, NSMenuDelegate {
    private static let mainStatusItemAutosaveName = "main-status-item-v1"

    enum State: String {
        case idle
        case done
        case thinking
        case background
        case tool
        case compacting
        case permission
        case needsInput = "needs_input"
        case waiting
    }

    let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var statusMenu = NSMenu()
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
    let statusIconTextGap: CGFloat = 5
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
        var cliSessionId: String
        var provider: String
        var hostSessionId: String
        var completionState: String
        var completedAt: Double
        var taskStartedAt: Double
        var turnId: String
        var mainTurnId: String
        var notificationTurnId: String
        var suppressCompletion: Bool
        var pid: Int32
        var entrypoint: String
        var entrypointSource: String
        var termProgram: String
        var focusTarget: FocusTarget
        var activity: String
        var backgroundTasks: [String]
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
        var lastPromptAt: Double
        var lastActivityAt: Double
        var idleCompactionCandidate: Bool
        var rowActivityAt: Double
        var attentionRequestedAt: Double
        var visibleUntilMs: Double
        var effectiveState: State

        init(json object: [String: Any], id: String) {
            self.id = id
            self.lastPromptAt = (object["lastPromptAt"] as? NSNumber)?.doubleValue ?? 0
            self.lastActivityAt = SessionStateRules.activityTimestamp(in: object)
            self.idleCompactionCandidate = SessionStateRules.isIdleClaudeCompactionCandidate(object)
            self.rowActivityAt = (object["lastActivityAt"] as? NSNumber)?.doubleValue ?? 0
            self.attentionRequestedAt = (object["attentionRequestedAt"] as? NSNumber)?.doubleValue ?? 0
            self.state = State(rawValue: object["state"] as? String ?? "idle") ?? .idle
            self.label = object["label"] as? String ?? ""
            self.tool = object["tool"] as? String ?? ""
            self.sessionKind = object["sessionKind"] as? String ?? ""
            self.threadName = object["threadName"] as? String ?? ""
            self.project = object["project"] as? String ?? ""
            self.sessionId = object["sessionId"] as? String ?? id
            self.cliSessionId = object["cliSessionId"] as? String ?? self.sessionId
            self.provider = object["provider"] as? String ?? "codex"
            self.hostSessionId = object["hostSessionId"] as? String ?? ""
            self.turnId = object["turnId"] as? String ?? ""
            self.pid = Int32(truncatingIfNeeded: (object["pid"] as? NSNumber)?.intValue ?? 0)
            self.entrypoint = object["entrypoint"] as? String ?? ""
            self.entrypointSource = object["entrypointSource"] as? String ?? ""
            self.termProgram = object["termProgram"] as? String ?? object["term_program"] as? String ?? ""
            self.focusTarget = FocusTarget(object: object["focusTarget"] as? [String: Any])
            self.activity = object["activity"] as? String ?? ""
            self.backgroundTasks = object["backgroundTasks"] as? [String] ?? []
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
            let turnDispatch = object["turnDispatch"] as? [String: Any]
            self.suppressCompletion = NotificationSoundRules.suppressesCompletion(provider: self.provider,
                turnId: self.notificationTurnId, dispatchTurnId: turnDispatch?["turnId"] as? String ?? "",
                dispatchedBy: turnDispatch?["dispatchedBy"] as? String ?? "")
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
    lazy var sessionIndexStore = SessionIndexStore(path: sessionIndexPath)
    var indexedSessionIds: Set<String> = []
    lazy var deletedThreadStore = DeletedThreadStore(path: globalStatePath)
    var deletedSessionIds: Set<String> = []
    var fileMTimes: [String: Date] = [:]
    var legacyMTime: Date = .distantPast
    var codexDesktopProcessCache = TimedBooleanCache()
    var claudeDesktopProcessCache = TimedBooleanCache()
    var desktopSessionProcessCaches: [Int32: TimedBooleanCache] = [:]
    var stateFileListing: (directory: String, modified: Date, names: [String])?
    var migratedStateFiles: [String: Date]?
    var migrationPending = false
    var measuredTextWidths: [String: CGFloat] = [:]
    var transcriptStates: [String: (size: UInt64, modified: Date, state: TranscriptTerminalState)] = [:]
    var lastMaintenanceTickAt: TimeInterval?
    var lastObservedActiveElapsedSecond: Int?
    var lastObservedMenuSecond: Int?
    var menuIsOpen = false
    var statusAppearanceObservation: NSKeyValueObservation?
    var menuLayoutFrozen = false
    var sessionMenuWidth = SessionMenuRules.minimumMenuWidth
    var sessionMenuTimeWidth: CGFloat = 74
    var sessionMenuItems: [(item: NSMenuItem, id: String)] = []
    var hideIdleAfter: TimeInterval {
        let stored = UserDefaults.standard.object(forKey: "hideIdleAfter") as? Double ?? 1800
        guard stored > 0 else { return SessionStateRules.sessionRetentionAfter }
        return min(stored, SessionStateRules.sessionRetentionAfter)
    }

    var activeProvider = "codex"
    var activeSessionId: String?
    var activeHasVisibleSession = false
    var iconAnimationTimer: Timer?
    var defaultIconTone: SessionRowStatus.Tone {
        StatusBarIconRules.tone(state: activeState.rawValue,
            unread: activeSessionId.map { completionNotices.unread[$0] != nil } ?? false,
            hasVisibleSession: activeHasVisibleSession)
    }
    let applicationIcons = ApplicationIconStore()
    var sessionSectionItemCount = 0
    var displayedSections: [MenuSessionSection] = []
    var menuSectionOrder: [MenuSessionSection] = []
    var menuGrouping: SessionMenuGrouping = .project
    var menuSorting: SessionMenuSort = .prompt
    var menuOpeningGrouping: SessionMenuGrouping = .project
    var menuOpeningSorting: SessionMenuSort = .prompt
    var displayedSummary = ""
    var activeStartedAt: Double = 0
    var activeState: State = .idle
    var frameIndex = 0
    var lastLoggedSignature = ""

    var showTimer = true
    var showStatusText = true
    var showSessionName = false
    var completionNoticeDuration: Double = CompletionNoticeRules.bannerLifetime
    var statusItemClickMonitor: Any?
    var globalShortcut: GlobalShortcutDefinition?
    var shortcutRegistered = true
    var shortcutRecorder: ShortcutRecorder?
    lazy var globalHotKeyRegistrar = GlobalHotKeyRegistrar { [weak self] in self?.performSessionShortcut() }
    var playNotificationSounds = true
    var lastSoundState: State = .idle
    let notificationObservationStartedAt = Date().timeIntervalSince1970
    var completionSoundObserver = CompletionSoundObserver()
    var completionNotices = CompletionNoticeState()
    lazy var completionUnreadStore = CompletionUnreadStore(path:
        ((stateDir as NSString).deletingLastPathComponent as NSString).appendingPathComponent("unread-completions.json"))
    var codexReadThreadIds: Set<String> = []
    let statusBitmapRenderer = StatusItemBitmapRenderer()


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
        if defaults.object(forKey: "showSessionName") != nil {
            showSessionName = defaults.bool(forKey: "showSessionName")
        }
        completionNoticeDuration = CompletionNoticeRules.duration(defaults.double(forKey: "completionNoticeDuration"))
        menuGrouping = SessionMenuGrouping(rawValue: defaults.string(forKey: "sessionMenuGrouping") ?? "") ?? .project
        menuSorting = SessionMenuSort(rawValue: defaults.string(forKey: "sessionMenuSorting") ?? "") ?? .prompt
        if defaults.object(forKey: "playNotificationSounds") != nil {
            playNotificationSounds = defaults.bool(forKey: "playNotificationSounds")
        }

        installStatusMenu()
        statusItem.isVisible = true
        if let button = statusItem.button {
            button.imageScaling = .scaleProportionallyDown
            button.toolTip = "Agent Status Bar"
        }
        installStatusAppearanceObservation()

        render(state: .idle, startedAt: 0)
        installStatusItemClickMonitor()
        globalShortcut = GlobalShortcutPreferences.load(defaults: defaults)
        shortcutRegistered = globalHotKeyRegistrar.register(globalShortcut)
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

    func installStatusAppearanceObservation() {
        guard let button = statusItem.button else { return }
        statusAppearanceObservation = button.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.applyTitle() }
        }
    }

    func menuWillOpen(_ menu: NSMenu) {
        menuIsOpen = true
        applyTitle()
        RunLoop.main.perform(inModes: [.default, .eventTracking]) { [weak self, weak menu] in
            guard let self, let menu, self.menuIsOpen else { return }
            self.reconcileMenuWidth(menu)
        }
    }

    func menuDidClose(_ menu: NSMenu) {
        menuIsOpen = false
        menuLayoutFrozen = false
        sessionMenuItems.removeAll()
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.applyTitle()
            if !self.menuIsOpen { self.installStatusMenu() }
        }
    }

    // NSMenu 复用时会沿用上次打开的宽度，长标题消失后菜单不会变窄；每次关闭后换新的菜单对象。
    func installStatusMenu() {
        statusMenu = NSMenu()
        statusMenu.delegate = self
        statusItem.menu = statusMenu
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

        let measuringOpening = !menuLayoutFrozen
        if measuringOpening {
            menuOpeningGrouping = menuGrouping
            menuOpeningSorting = menuSorting
            menuSectionOrder = SessionMenuRules.sections(menuSnapshots(visibleMenuSessions()),
                grouping: menuOpeningGrouping, sort: menuOpeningSorting)
            measureMenuLayout(menu)
            menuLayoutFrozen = true
        }
        menu.minimumWidth = sessionMenuWidth

        addSessionsSection(to: menu)

        let settings = NSMenuItem(title: "Settings", action: nil, keyEquivalent: "")
        let submenu = NSMenu()
        submenu.autoenablesItems = false
        let panel = NSMenuItem()
        panel.view = makeSettingsPanel()
        submenu.addItem(panel)
        settings.submenu = submenu
        menu.addItem(settings)
        let quitItem = NSMenuItem(title: "Quit Agent Status Bar", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
    }

    func reconcileMenuWidth(_ menu: NSMenu) {
        // NSMenu.size 在重建时可能仍缓存上次打开的宽度；只采用已挂到窗口上的真实内容宽度。
        guard let actual = menu.items.compactMap(\.view).first?.window?.contentView?.bounds.width else { return }
        guard actual.isFinite, actual > 0, actual != sessionMenuWidth else { return }
        sessionMenuWidth = actual
        menu.minimumWidth = actual
        for view in menu.items.compactMap(\.view) {
            view.frame.size.width = actual
            view.needsLayout = true
            view.layoutSubtreeIfNeeded()
        }
    }

    func header(_ title: String) -> NSMenuItem {
        let item = NSMenuItem()
        item.view = MenuSectionHeaderView(title: title, width: sessionMenuWidth)
        return item
    }

    func menuSnapshots(_ visible: [Session]) -> [MenuSessionSnapshot] {
        visible.map { session in
            let claude = claudeThreadMetadata[session.id]
            let codexId = session.sessionId.isEmpty ? session.id : session.sessionId
            let directory = SessionMenuRules.projectDirectory(provider: session.provider,
                claudeCwd: claude?.cwd ?? "", claudeOriginCwd: claude?.originCwd ?? "",
                codexCwd: threadMetadata[codexId]?.cwd ?? "")
            return MenuSessionSnapshot(id: session.id, project: session.project, state: session.effectiveState.rawValue,
                unread: completionNotices.unread[session.id] != nil, directory: directory,
                lastPromptAt: session.lastPromptAt, timestamp: session.ts, lastActivityAt: session.lastActivityAt)
        }
    }

    func menuScreenVisibleWidth() -> CGFloat {
        (statusItem.button?.window?.screen ?? NSScreen.main)?.visibleFrame.width ?? 1400
    }

    func nativeMenuItemsWidth(font: NSFont) -> CGFloat {
        let menu = NSMenu()
        menu.font = font
        let settings = NSMenuItem(title: "Settings", action: nil, keyEquivalent: "")
        settings.submenu = NSMenu()
        menu.addItem(settings)
        menu.addItem(NSMenuItem(title: "Quit Agent Status Bar", action: nil, keyEquivalent: "q"))
        return menu.size.width
    }

    func measureMenuLayout(_ menu: NSMenu) {
        let visible = visibleMenuSessions()
        let snapshots = menuSnapshots(visible)
        let titleField = NSTextField(labelWithString: "")
        titleField.lineBreakMode = .byTruncatingTail
        var measured = MenuWidthMeasurements()
        var times = [CompactMenuText.width("now", font: MenuTypography.time)]
        for session in visible {
            let running = SessionMenuRules.status(state: session.effectiveState.rawValue).kind == .running
            let time = sessionRowTime(session) ?? ""
            times.append(CompactMenuText.width(time, font: MenuTypography.time))
            if running {
                times.append(CompactMenuText.width("9:59:59", font: MenuTypography.time))
                times.append(CompactMenuText.width("599m 59s", font: MenuTypography.time))
            }
            titleField.stringValue = sessionName(for: session)
            titleField.font = MenuTypography.title(unread: completionNotices.unread[session.id] != nil)
            let attention: CGFloat = SessionMenuRules.attentionSymbol(state: session.effectiveState.rawValue) == nil ? 0 : 20
            let cli: CGFloat = surfaceTag(for: session) == "CLI" ? 34 : 0
            measured.rows.append(MenuRowMeasurement(title: SessionRowView.requiredTitleWidth(titleField), accessories: attention + cli))
        }
        sessionMenuTimeWidth = ceil(times.max() ?? 0)
        measured.timeColumn = sessionMenuTimeWidth
        measured.summaryTags = SessionMenuRules.summaryTags(snapshots).map { CompactMenuText.width($0.text, font: MenuTypography.summary) + 12 }
        measured.groups = menuSectionOrder.filter { !$0.title.isEmpty }.map {
            MenuGroupMeasurement(title: CompactMenuText.width($0.title, font: MenuTypography.group),
                count: CompactMenuText.width(String($0.ids.count), font: MenuTypography.group))
        }
        titleField.stringValue = "Sessions"; titleField.font = MenuTypography.section
        measured.heading = SessionMenuRules.contentInset + titleField.intrinsicContentSize.width + 14
        measured.nativeItems = nativeMenuItemsWidth(font: menu.font)
        sessionMenuWidth = SessionMenuRules.menuWidth(measured, screenVisibleWidth: menuScreenVisibleWidth())
    }

    func addSessionsSection(to menu: NSMenu) {
        let visible = visibleMenuSessions()
        let snapshots = menuSnapshots(visible)
        menuSectionOrder = SessionMenuRules.extendingOrder(menuSectionOrder,
            with: SessionMenuRules.sections(snapshots, grouping: menuOpeningGrouping, sort: menuOpeningSorting))
        displayedSections = SessionMenuRules.visibleSections(menuSectionOrder, ids: Set(visible.map(\.id)))
        displayedSummary = SessionMenuRules.summary(snapshots)
        var index = 0
        func insert(_ item: NSMenuItem) {
            menu.insertItem(item, at: index)
            index += 1
        }
        let summary = NSMenuItem()
        summary.view = SessionSummaryView(tags: SessionMenuRules.summaryTags(snapshots), width: sessionMenuWidth)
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
            if !hasSessionsHeading { insert(header("Sessions")); hasSessionsHeading = true }
            if !section.title.isEmpty {
                let group = NSMenuItem()
                group.view = SessionGroupHeaderView(title: section.title, count: section.ids.count, width: sessionMenuWidth)
                insert(group)
            }
            for id in section.ids {
                guard let session = byId[id] else { continue }
                let row = SessionRowView(id: id, width: sessionMenuWidth)
                configureSessionRow(row, session)
                let item = NSMenuItem()
                item.view = row
                row.onClick = { [weak self] in self?.activateSession(id) }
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

    @objc func toggleSessionName() {
        showSessionName.toggle()
        UserDefaults.standard.set(showSessionName, forKey: "showSessionName")
        applyTitle()
    }

    @objc func chooseCompletionNoticeDuration(_ sender: NSMenuItem) {
        guard let seconds = sender.representedObject as? Double else { return }
        let duration = CompletionNoticeRules.duration(seconds)
        guard duration != completionNoticeDuration else { return }
        let now = Date().timeIntervalSince1970
        completionNoticeDuration = duration
        UserDefaults.standard.set(completionNoticeDuration, forKey: "completionNoticeDuration")
        completionNotices = CompletionNoticeRules.changingDuration(completionNotices, to: duration, now: now)
        updateCompletionNotices(now: now)
        applyTitle()
    }

    func settingsPanelState() -> SettingsPanelState {
        SettingsPanelState(timer: showTimer, sessionName: showSessionName, statusText: showStatusText,
            sounds: playNotificationSounds, noticeDuration: completionNoticeDuration, hideIdle: hideIdleAfter,
            shortcut: globalShortcut?.displayText ?? "Off", shortcutAvailable: shortcutRegistered,
            version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—",
            grouping: menuGrouping, sorting: menuSorting)
    }

    func makeSettingsPanel() -> SettingsPanelView {
        let panel = SettingsPanelView(state: settingsPanelState())
        panel.onAction = { [weak self, weak panel] action in
            guard let self else { return }
            self.performSettingsAction(action)
            panel?.configure(self.settingsPanelState())
        }
        panel.onSelection = { [weak self, weak panel] action, value in
            guard let self else { return }
            self.performSettingsAction(action, selection: value)
            panel?.configure(self.settingsPanelState())
        }
        return panel
    }

    func performSettingsAction(_ action: SettingsPanelAction, selection: SettingsChoiceValue? = nil) {
        if let selection, !SettingsPanelRules.choices(for: action).contains(where: { $0.value == selection }) { return }
        switch action {
        case .timer: toggleTimer()
        case .sessionName: toggleSessionName()
        case .statusText: toggleStatusText()
        case .sounds: toggleNotificationSounds()
        case .noticeDuration:
            guard case let .seconds(seconds) = selection else { return }
            let item = NSMenuItem()
            item.representedObject = seconds
            chooseCompletionNoticeDuration(item)
        case .hideIdle:
            guard case let .seconds(seconds) = selection else { return }
            let item = NSMenuItem()
            item.representedObject = seconds
            chooseHideIdle(item)
            refreshOpenMenuRows(codexRunning: codexDesktopProcessExists())
        case .shortcut: setSessionShortcut()
        case .grouping:
            guard case let .grouping(grouping) = selection else { return }
            menuGrouping = grouping
            UserDefaults.standard.set(menuGrouping.rawValue, forKey: "sessionMenuGrouping")
            applyMenuOrderingNow()
        case .sorting:
            guard case let .sorting(sorting) = selection else { return }
            menuSorting = sorting
            UserDefaults.standard.set(menuSorting.rawValue, forKey: "sessionMenuSorting")
            applyMenuOrderingNow()
        case .stateFolder: statusMenu.cancelTracking(); revealStateFile()
        case .reset:
            resetStatus()
            updateCompletionNotices()
            refreshOpenMenuRows(codexRunning: codexDesktopProcessExists())
        }
    }

    // 用户主动改分组或排序时，丢弃打开菜单时冻结的顺序，立即按新设置重排。
    func applyMenuOrderingNow() {
        menuOpeningGrouping = menuGrouping
        menuOpeningSorting = menuSorting
        guard menuLayoutFrozen else { return }
        menuSectionOrder = []
        refreshOpenMenuRows(codexRunning: codexDesktopProcessExists())
    }

    func activateSession(_ id: String) {
        statusMenu.cancelTracking()
        markCompletionRead(id)
        if let session = sessions[id] { openSession(session) }
    }

    @objc func setSessionShortcut() {
        statusMenu.cancelTracking()
        guard shortcutRecorder == nil else { shortcutRecorder?.showWindow(nil); return }
        globalHotKeyRegistrar.unregister()
        let recorder = ShortcutRecorder()
        shortcutRecorder = recorder
        recorder.onFinish = { [weak self] shortcut, saved in
            guard let self else { return }
            if saved { self.globalShortcut = shortcut; GlobalShortcutPreferences.save(shortcut) }
            self.shortcutRegistered = self.globalHotKeyRegistrar.register(self.globalShortcut)
            self.shortcutRecorder = nil
        }
        NSApp.activate(ignoringOtherApps: true)
        recorder.window?.center()
        recorder.showWindow(nil)
        recorder.window?.makeKeyAndOrderFront(nil)
    }

    func performSessionShortcut() {
        updateCompletionNotices()
        if let id = CompletionNoticeRules.shortcutSession(completionNotices, availableIds: Set(sessions.keys),
            now: Date().timeIntervalSince1970) { activateSession(id) }
        else { statusItem.button?.performClick(nil) }
    }

    func handleCompletionNoticeClick(isRightClick: Bool, optionPressed: Bool,
                                     now: Double = Date().timeIntervalSince1970) -> Bool {
        guard let id = CompletionNoticeRules.clickedSession(completionNotices, isRightClick: isRightClick,
            optionPressed: optionPressed, availableIds: Set(sessions.keys), now: now) else { return false }
        activateSession(id)
        return true
    }

    func installStatusItemClickMonitor() {
        statusItemClickMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
            guard let self, let button = self.statusItem.button, let window = button.window,
                  event.window === window, !event.modifierFlags.contains(.command),
                  button.bounds.contains(button.convert(event.locationInWindow, from: nil)) else { return event }
            let handled = self.handleCompletionNoticeClick(
                isRightClick: event.type == .rightMouseDown || event.modifierFlags.contains(.control),
                optionPressed: event.modifierFlags.contains(.option))
            return handled ? nil : event
        }
    }

    deinit {
        if let monitor = statusItemClickMonitor { NSEvent.removeMonitor(monitor) }
    }

    @objc func toggleNotificationSounds() {
        playNotificationSounds.toggle()
        UserDefaults.standard.set(playNotificationSounds, forKey: "playNotificationSounds")
    }

    @objc func chooseHideIdle(_ sender: NSMenuItem) {
        guard let seconds = sender.representedObject as? Double else { return }
        UserDefaults.standard.set(seconds, forKey: "hideIdleAfter")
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
        render(state: .idle, startedAt: 0)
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

    func modificationDate(_ path: String) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
    }

    // 增删文件会改变目录修改时间；目录没变时沿用上次的文件名。先取时间再列目录，避免漏掉期间的变化。
    func stateFileNames() -> [String] {
        let stateDir = self.stateDir
        let modified = modificationDate(stateDir)
        if let modified, let cached = stateFileListing, cached.directory == stateDir, cached.modified == modified { return cached.names }
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: stateDir)) ?? []).filter { $0.hasSuffix(".json") }
        stateFileListing = modified.map { (stateDir, $0, names) }
        return names
    }

    func stateFileModificationDates() -> [String: Date] {
        let directory = stateDir as NSString
        return stateFileNames().reduce(into: [:]) { result, file in
            result[file] = modificationDate(directory.appendingPathComponent(file))
        }
    }

    @discardableResult
    func reloadSessions() -> Bool {
        var modified = stateFileModificationDates()
        var migration = ClaudeStateMigrationResult()
        // 迁移要解析全部状态文件，只在文件有变化或上次有未完成的迁移时执行。
        if modified != migratedStateFiles || migrationPending {
            migratedStateFiles = modified
            migration = migrateClaudeStateFiles()
            migrationPending = !migration.supersededFiles.isEmpty
            if migration.changed { modified = stateFileModificationDates() }
        }
        let sessionIndexChanged = refreshSessionIndex()
        let deletedThreadsChanged = refreshDeletedThreads()
        let files = modified.keys.filter { !migration.supersededFiles.contains($0) }
        if files.isEmpty {
            let changed = loadLegacyStateIfNeeded()
            let hadMetadata = !threadMetadata.isEmpty
            threadMetadata.removeAll()
            playCompletionSoundIfNeeded()
            return changed || hadMetadata || sessionIndexChanged || deletedThreadsChanged
        }

        var changed = migration.changed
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
            guard let mtime = modified[file], fileMTimes[file] != mtime else { continue }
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

    @discardableResult
    func migrateClaudeStateFiles() -> ClaudeStateMigrationResult {
        ClaudeSessionStateMigrator.migrate(directory: stateDir) { aliases in
            let next = CompletionNoticeRules.rekeySessions(aliases, from: completionNotices)
            guard next.unread == completionNotices.unread || completionUnreadStore.save(next.unread) else { return false }
            completionNotices = next
            completionSoundObserver.rekeySessions(aliases)
            return true
        }
    }

    func notificationSnapshots() -> [String: SessionNotificationSnapshot] {
        Dictionary(uniqueKeysWithValues: sessions.filter {
            !isDeletedThread($0.value) && !isSuppressedSession($0.value)
        }.map { sessionId, session in
            (sessionId, SessionNotificationSnapshot(
                state: session.mainState.rawValue,
                timestamp: session.ts,
                turnId: session.notificationTurnId,
                completedAt: completionTimestamp(for: session),
                suppressCompletion: session.suppressCompletion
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
                cliSessionId: session.provider == "claude" ? session.cliSessionId : (session.sessionId.isEmpty ? session.id : session.sessionId),
                isCLI: surfaceTag(for: session) == "CLI", name: sessionName(for: session),
                state: session.mainState.rawValue, turnId: session.notificationTurnId,
                completedAt: completionTimestamp(for: session),
                hostSessionId: ClaudeSessionMetadataRules.normalizedHostId(session.hostSessionId) ?? session.hostSessionId,
                attentionState: session.effectiveState.rawValue,
                timestamp: session.attentionRequestedAt > 0 ? session.attentionRequestedAt : session.ts,
                isAvailable: !isArchivedThread(session) && !isDeletedThread(session),
                suppressCompletion: session.suppressCompletion)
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
            newCompletionKeys: newKeys, clickedId: clickedId, context: context, now: now, duration: completionNoticeDuration)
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
            ClaudeSessionReference(id: $0.id, hostSessionId: $0.hostSessionId, cliSessionId: $0.cliSessionId)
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
        case .thinking, .tool, .compacting, .permission, .needsInput, .waiting, .background:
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
            updateStatusIconSource(lead: nil)
            logRender(state: .idle, label: "", startedAt: 0)
            render(state: .idle, startedAt: 0)
            return
        }

        updateStatusIconSource(lead: lead)
        let state = lead.effectiveState
        let label = SessionMenuRules.status(state: state.rawValue, unread: completionNotices.unread[lead.id] != nil).text
        let startedAt = state == .thinking || state == .tool || state == .compacting || state == .background ?
            presentationStartedAt(for: lead) : 0
        logRender(state: state, label: label, startedAt: startedAt)
        render(state: state, startedAt: startedAt)
    }

    func updateStatusIconSource(lead: Session?) {
        activeHasVisibleSession = !visibleMenuSessions().isEmpty
        activeSessionId = activeHasVisibleSession ? lead?.id : nil
        activeProvider = StatusBarIconRules.provider(leadProvider: activeHasVisibleSession ? lead?.provider : nil,
            sessions: sessions.values.map { StatusBarIconSession(id: $0.id, provider: $0.provider, timestamp: $0.ts) })
    }

    func settleClaudeBackground(_ session: inout Session, now: Double) {
        guard session.provider == "claude", session.mainState == .background,
              let tail = transcriptTail(ofFileAt: session.transcript) else { return }
        let completedAt = TranscriptStateRules.backgroundCompletionTimestamp(in: tail, pending: session.backgroundTasks,
            after: session.lastActivityAt, now: now)
        guard completedAt > 0 else { return }
        session.state = .done; session.mainState = .done
        session.label = ""; session.mainLabel = ""
        session.startedAt = 0; session.mainStartedAt = 0
        session.completionState = "completed"; session.completedAt = completedAt
        session.lastActivityAt = completedAt; session.rowActivityAt = completedAt
        session.backgroundTasks = []
    }

    func refreshEffectiveSessionStates(codexRunning: Bool) {
        let now = Date().timeIntervalSince1970
        let claudeRunning = claudeDesktopProcessExists(now: now)
        for id in Array(sessions.keys) {
            guard var session = sessions[id] else { continue }
            settleClaudeBackground(&session, now: now)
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
            } else {
                session.effectiveState = derivedState
            }
            if SessionStateRules.shouldReadTerminalActivity(state: session.state.rawValue, effectiveState: session.effectiveState.rawValue),
               let tail = transcriptTail(ofFileAt: session.transcript) {
                let terminal = TranscriptStateRules.terminalSnapshot(in: tail, after: session.ts,
                    provider: session.provider, turnId: session.mainTurnId)
                let activity = SessionStateRules.activityTimestamp(previous: session.lastActivityAt, terminal: terminal)
                if activity != session.lastActivityAt { session.rowActivityAt = activity }
                session.lastActivityAt = activity
            }
            sessions[id] = session
        }
    }

    func cleanupSessionFilesOnStartup() {
        migrateClaudeStateFiles()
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
            let a = SessionMenuRules.promptTime(left.lastPromptAt, timestamp: left.ts)
            let b = SessionMenuRules.promptTime(right.lastPromptAt, timestamp: right.ts)
            return a == b ? left.id < right.id : a > b
        }

        let filtered = ordered.filter { session in
            if isHiddenSideChatMenuSession(session, now: now) {
                return false
            }
            return !SessionStateRules.shouldHideSession(
                effectiveState: session.effectiveState.rawValue,
                lastActivityAt: session.lastActivityAt,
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
        menuSectionOrder = SessionMenuRules.extendingOrder(menuSectionOrder,
            with: SessionMenuRules.sections(snapshots, grouping: menuOpeningGrouping, sort: menuOpeningSorting))
        let visibleOrder = SessionMenuRules.visibleSections(menuSectionOrder, ids: Set(snapshots.map(\.id)))
        if visibleOrder != displayedSections || SessionMenuRules.summary(snapshots) != displayedSummary {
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
        row.configure(name: sessionName(for: session), timer: sessionRowTime(session),
                      provider: session.provider, sourceIcon: applicationIcons.image(provider: session.provider),
                      status: SessionMenuRules.status(state: session.effectiveState.rawValue,
                                                     unread: completionNotices.unread[session.id] != nil),
                      isCLI: surfaceTag(for: session) == "CLI", unread: completionNotices.unread[session.id] != nil,
                      attentionSymbol: SessionMenuRules.attentionSymbol(state: session.effectiveState.rawValue),
                      timeColumnWidth: sessionMenuTimeWidth)
    }

    func sessionRowTime(_ session: Session) -> String? {
        let running = SessionMenuRules.status(state: session.effectiveState.rawValue).kind == .running
        return running ? sessionTimer(for: session) : SessionMenuRules.relativeTime(
            lastActivityAt: session.rowActivityAt, timestamp: session.ts, now: Date().timeIntervalSince1970)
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
        guard (session.effectiveState == .thinking || session.effectiveState == .tool || session.effectiveState == .compacting || session.effectiveState == .background), startedAt > 0 else {
            return nil
        }
        return elapsed(max(0, Int(Date().timeIntervalSince1970 - startedAt)))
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
            SessionStateRules.isDesktopHostCommand(self.processPath(pid: pid))
        }
        desktopSessionProcessCaches[pid] = cache
        return result
    }

    // 只需可执行文件路径；用系统调用查询，不在主线程启动 ps 并等待。
    func processPath(pid: Int32) -> String {
        guard pid > 0 else { return "" }
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : ""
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
            if [.permission, .needsInput, .tool, .thinking, .compacting, .waiting, .background].contains(session.effectiveState) {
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
            codexRunning: codexRunning, claudeRunning: claudeDesktopProcessExists(), hasLiveSession: hasLiveSession(),
            hasSessionShortcut: globalShortcut != nil && shortcutRegistered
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
        var terminalState = transcriptTerminalState(
            session.transcript, after: session.ts, provider: session.provider, turnId: session.mainTurnId
        )
        if terminalState == .none, state == .compacting, session.idleCompactionCandidate,
           let tail = transcriptTail(ofFileAt: session.transcript) {
            terminalState = TranscriptStateRules.idleClaudeCompactionTerminalState(in: tail,
                after: session.lastPromptAt, before: session.taskStartedAt, turnId: session.mainTurnId)
        }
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
              let tools = facts["runningMainTools"] as? [String: Any] else { return }
        let terminal = TranscriptStateRules.terminalSnapshot(in: transcriptTail(ofFileAt: session.transcript) ?? "",
            after: session.ts, provider: "claude", turnId: session.mainTurnId)
        let previousActivity = SessionStateRules.activityTimestamp(in: object)
        let activity = SessionStateRules.activityTimestamp(previous: previousActivity, terminal: terminal)
        guard !tools.isEmpty || activity > previousActivity else { return }
        facts["runningMainTools"] = [:] as [String: Any]
        object["statusFacts"] = facts
        object["lastActivityAt"] = activity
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
        guard !path.isEmpty, let attrs = try? FileManager.default.attributesOfItem(atPath: path),
              let size = (attrs[.size] as? NSNumber)?.uint64Value,
              let modified = attrs[.modificationDate] as? Date else { return .none }
        // 对话记录没有新内容时，相同查询的结果不变，不重复读取和解析。
        let key = [path, String(stateTimestamp), provider, turnId].joined(separator: "\u{1f}")
        if let cached = transcriptStates[key], cached.size == size, cached.modified == modified { return cached.state }
        guard let tail = transcriptTail(ofFileAt: path) else { return .none }
        let state = TranscriptStateRules.terminalState(in: tail, after: stateTimestamp, provider: provider, turnId: turnId)
        if transcriptStates.count > 500 { transcriptStates.removeAll() }
        transcriptStates[key] = (size, modified, state)
        return state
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

    func render(state: State, startedAt: Double) {
        playSoundIfNeeded(for: state)
        activeState = state
        activeStartedAt = startedAt

        synchronizeIconAnimation()
        applyTitle()
    }

    func synchronizeIconAnimation() {
        guard StatusBarIconRules.shouldAnimate(tone: defaultIconTone) else {
            iconAnimationTimer?.invalidate()
            iconAnimationTimer = nil
            frameIndex = 0
            return
        }
        guard iconAnimationTimer == nil else { return }
        let timer = Timer(timeInterval: StatusBarIconRules.animationInterval, repeats: true) { [weak self] _ in
            self?.advanceIconAnimation()
        }
        iconAnimationTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func advanceIconAnimation() {
        frameIndex = (frameIndex + 1) % 16
        applyTitle()
    }

    func playSoundIfNeeded(for state: State) {
        guard state != lastSoundState else { return }
        lastSoundState = state
        guard playNotificationSounds else { return }
        if SessionMenuRules.status(state: state.rawValue).kind == .needsAuth {
            playSystemSound(named: "Ping")
        }
    }

    func playSystemSound(named name: String) {
        NSSound(named: NSSound.Name(name))?.play()
    }

    func applyTitle() {
        guard let button = statusItem.button else { return }
        if let banner = CompletionNoticeRules.visibleBanner(completionNotices,
            now: Date().timeIntervalSince1970) {
            applyCompletionBanner(banner, to: button)
            return
        }
        let displayStatus = SessionMenuRules.status(state: activeState.rawValue,
            unread: activeSessionId.map { completionNotices.unread[$0] != nil } ?? false)
        let fullName = activeSessionId.flatMap { sessions[$0] }.map { sessionName(for: $0) } ?? ""
        let parts = StatusBarTitleRules.parts(name: fullName, hasVisibleSession: activeHasVisibleSession,
            state: activeState.rawValue, unread: activeSessionId.map { completionNotices.unread[$0] != nil } ?? false,
            timer: currentStatusTimer(),
            showSessionName: showSessionName, showStatusText: showStatusText, showTimer: showTimer)
        if parts.iconOnly {
            applyIconOnlyStatus(to: button, toolTip: displayStatus.text)
            return
        }

        let label = parts.label
        let displayedTimer = parts.timer
        let layout = statusTitleLayout(label: label, timer: displayedTimer, sessionName: parts.sessionName)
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
            textColor: .labelColor,
            sessionName: parts.sessionName,
            sessionNameRect: NSRect(x: layout.nameX, y: statusVerticalInset, width: layout.nameWidth,
                                    height: height - statusVerticalInset * 2)
        )
        let cacheKey = [
            activeState.rawValue,
            activeProvider,
            defaultIconTone.rawValue,
            String(frameIndex),
            parts.sessionName,
            label,
            displayedTimer,
            String(Int(layout.itemWidth)),
            String(Int(height)),
            appearanceName,
            statusIconForeground().rawValue,
        ].joined(separator: "|")

        var image: NSImage?
        button.effectiveAppearance.performAsCurrentDrawingAppearance {
            image = statusBitmapRenderer.image(cacheKey: cacheKey, content: content)
        }
        updateButton(button, image: image, length: layout.itemWidth, scaling: .scaleNone,
                     toolTip: parts.sessionName.isEmpty ? displayStatus.text : fullName + " — " + displayStatus.text)
        applyAccessibility(to: button, label: [parts.sessionName, label].filter { !$0.isEmpty }.joined(separator: ", "), timer: displayedTimer)
    }

    // 图标动画每秒刷新多次；重复写入相同属性也会触发 AppKit 重新布局，所以只写变化的部分。
    func updateButton(_ button: NSStatusBarButton, image: NSImage?, length: CGFloat,
                      scaling: NSImageScaling, toolTip: String) {
        if statusItem.length != length { statusItem.length = length }
        if !button.title.isEmpty { button.title = "" }
        if button.image !== image { button.image = image }
        if button.imagePosition != .imageOnly { button.imagePosition = .imageOnly }
        if button.imageScaling != scaling { button.imageScaling = scaling }
        if button.toolTip != toolTip { button.toolTip = toolTip }
    }

    func applyIconOnlyStatus(to button: NSStatusBarButton, toolTip: String) {
        updateButton(button, image: icon(for: activeState, frame: frameIndex), length: NSStatusItem.squareLength,
                     scaling: .scaleProportionallyDown, toolTip: toolTip)
        applyAccessibility(to: button, label: "", timer: "")
    }

    func applyCompletionBanner(_ banner: CompletionNoticeBanner, to button: NSStatusBarButton) {
        let layout = statusTitleLayout(label: banner.label, timer: "")
        let height = max(button.bounds.height, NSStatusItem.squareLength)
        let sourceIcon = statusIcon(provider: banner.provider, tone: banner.iconTone)
        let content = StatusItemBitmapContent(size: NSSize(width: layout.itemWidth, height: height), icon: sourceIcon,
            iconRect: NSRect(x: statusIconLeftInset, y: (height - statusIconWidth) / 2, width: statusIconWidth, height: statusIconWidth),
            label: banner.label, labelRect: NSRect(x: layout.textX, y: 0, width: layout.textWidth, height: height),
            timer: "", timerRect: .zero, font: statusTitleFont(), textColor: .labelColor)
        var image: NSImage?
        button.effectiveAppearance.performAsCurrentDrawingAppearance {
            image = statusBitmapRenderer.image(cacheKey: "notice|\(banner.kind)|\(banner.provider)|\(banner.label)|\(button.effectiveAppearance.name.rawValue)|\(statusIconForeground().rawValue)", content: content)
        }
        updateButton(button, image: image, length: layout.itemWidth, scaling: .scaleNone,
                     toolTip: banner.name + " — " + banner.displayStatus.text)
        applyAccessibility(to: button, label: banner.label, timer: "")
    }

    func applyAccessibility(to button: NSStatusBarButton, label: String, timer: String) {
        let status = SessionMenuRules.status(state: activeState.rawValue,
            unread: activeSessionId.map { completionNotices.unread[$0] != nil } ?? false)
        let stateLabel = label.isEmpty ? status.text : label
        let value = timer.isEmpty ? stateLabel : "\(stateLabel), \(timer)"
        button.setAccessibilityLabel("Agent Status Bar")
        button.setAccessibilityValue(value)
    }

    struct StatusTitleLayout {
        let itemWidth: CGFloat
        let nameX: CGFloat
        let nameWidth: CGFloat
        let textX: CGFloat
        let textWidth: CGFloat
        let timerX: CGFloat
        let timerWidth: CGFloat
    }

    func statusTitleLayout(label: String, timer: String, sessionName: String = "") -> StatusTitleLayout {
        let nameWidth = sessionName.isEmpty ? 0 : ceil(measuredTextWidth(sessionName))
        let textWidth = label.isEmpty ? 0 : ceil(measuredTextWidth(label))
        let hasTimer = !timer.isEmpty
        let timerWidth = hasTimer ? ceil(measuredTextWidth(timer)) + statusTimerSafetyPadding : 0
        let layout = StatusBarTitleRules.layout(nameWidth: Double(nameWidth), textWidth: Double(textWidth), timerWidth: Double(timerWidth),
            iconInset: Double(statusIconLeftInset), iconWidth: Double(statusIconWidth), iconTextGap: Double(statusIconTextGap),
            textGap: Double(statusTextTimerGap), iconTimerGap: Double(statusIconTimerGap))
        return StatusTitleLayout(itemWidth: CGFloat(layout.itemWidth), nameX: CGFloat(layout.nameX), nameWidth: CGFloat(layout.nameWidth),
            textX: CGFloat(layout.textX), textWidth: CGFloat(layout.textWidth), timerX: CGFloat(layout.timerX), timerWidth: CGFloat(layout.timerWidth))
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
        if let width = measuredTextWidths[text] { return width }
        let width = (text as NSString).size(withAttributes: statusTitleAttributes()).width
        if measuredTextWidths.count > 200 { measuredTextWidths.removeAll() }
        measuredTextWidths[text] = width
        return width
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
        statusIcon(provider: activeProvider, tone: defaultIconTone,
            opacity: StatusBarIconRules.opacity(tone: defaultIconTone, frame: frame))
    }

    func statusIconForeground() -> StatusBarIconRules.Foreground {
        let button = statusItem.button
        let dark = button?.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        return StatusBarIconRules.foreground(darkAppearance: dark,
            highlighted: menuIsOpen || button?.isHighlighted == true)
    }

    func statusIcon(provider: String, tone: SessionRowStatus.Tone, opacity: Double = 1) -> NSImage {
        let template = applicationIcons.menuBarTemplateImage(provider: provider)
        let foreground: NSColor? = template == nil ? nil : (statusIconForeground() == .white ? .white : .black)
        return ApplicationStatusIconRenderer.image(source: template ?? applicationIcons.menuBarImage(provider: provider),
            provider: provider, tone: tone, opacity: opacity, foreground: foreground)
    }

}

RuntimeEnvironment.clearInheritedAgentEnvironment()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = StatusController()
app.run()
