#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const swift = fs
  .readdirSync("Sources")
  .filter((file) => file.endsWith(".swift"))
  .map((file) => fs.readFileSync(path.join("Sources", file), "utf8"))
  .join("\n");
const readme = fs.readFileSync("README.md", "utf8");
const docs = fs.existsSync("docs/sessions-menu.md")
  ? fs.readFileSync("docs/sessions-menu.md", "utf8")
  : "";
const writer = fs.readFileSync("scripts/agent-status-writer.js", "utf8");
const lifecycleWriter = fs.readFileSync("scripts/agent-lifecycle-writer.js", "utf8");
const visibilityRules = fs.readFileSync("scripts/lib/session-visibility.js", "utf8");
const buildScript = fs.readFileSync("build.sh", "utf8");
const runScript = fs.readFileSync("script/build_and_run.sh", "utf8");
const visualStatusDocs = fs.readFileSync("docs/visual-status.md", "utf8");
const buildBundleIdentifier = buildScript.match(
  /<key>CFBundleIdentifier<\/key><string>([^<]+)<\/string>/,
)?.[1] ?? "";
const sessionClick = swift.slice(
  swift.indexOf("    func openSession(_ session: Session)"),
  swift.indexOf("    func isDesktopSession(", swift.indexOf("    func openSession(_ session: Session)")),
);

const checks = [
  ["Session shortcut uses Carbon without legacy visibility actions", swift.includes("RegisterEventHotKey") && swift.includes("performSessionShortcut") && !swift.includes("performGlobalCodexToggle") && !swift.includes("AXIsProcessTrusted")],
  ["Runtime application icons are cached with neutral fallbacks", swift.includes("urlForApplication(withBundleIdentifier: bundleId)") && swift.includes("icon(forFile:") && swift.includes("ApplicationIconStore") && swift.includes("sourceAbbreviation")],
  ["Menu summary counts only visible sessions", swift.includes("menuSnapshots(visibleMenuSessions())") && swift.includes("SessionMenuRules.summary(snapshots)")],
  ["Main provider and animation participate in icon cache key", swift.includes("updateStatusIconSource(lead: lead)") && swift.includes("activeProvider,") && swift.includes("String(frameIndex)") && !swift.includes("IconStyle")],
  ["Swift defines SessionRowView", swift.includes("final class SessionRowView")],
  ["Swift uses compact single-line rows with tooltip status", swift.includes("private let rowH: CGFloat = 24") && !swift.includes("private let statusField") && swift.includes("toolTip = status.text")],
  ["Swift shares status color and gives selected rows a white ring", swift.includes("SessionStatusDrawing.dot(in: bounds") && swift.includes("statusDot.borderColor = hovered ? .white : .windowBackgroundColor") && swift.includes("case .blue: return .systemBlue") && swift.includes("rect.insetBy(dx: 1.5, dy: 1.5)")],
  ["Swift has Sessions menu section", swift.includes('header("Sessions")')],
  ["Swift uses native menu groups below Sessions", !swift.includes('header("Options")') && !swift.includes('header("Icon")') && !swift.includes('header("Diagnostics")')],
  ["Swift uses one Settings panel without nested settings menus", swift.includes('title: "Settings"') && swift.includes("panel.view = makeSettingsPanel()") && !swift.includes("appearanceItem") && !swift.includes("diagnosticsItem")],
  ["Settings groups use accent switches and explicit choice panels", swift.includes("MenuAccentSwitch(frame:") && swift.includes("NSColor.controlAccentColor") && swift.includes('heading("Menu bar")') && swift.includes('heading("Notices")') && swift.includes('heading("List")') && swift.includes("SettingsPanelRules.choices(for:") && swift.includes("trackChoices(panel)") && !swift.includes("SettingsPanelRules.next")],
  ["Settings value symbols and checked-row placement share measured geometry", swift.includes('systemSymbolName: "chevron.up.chevron.down"') && swift.includes("pointSize: 9.5") && swift.includes("valueInkCenterY") && swift.includes("SettingsPanelRules.choiceFrame") && !swift.includes('title + " ⌄"')],
  ["Swift makes custom session rows keyboard accessible", swift.includes("override func accessibilityPerformPress() -> Bool") && swift.includes("override func keyDown(with event: NSEvent)") && swift.includes("setAccessibilityValue")],
  ["Settings footer replaces About with version and state actions", swift.includes('"CFBundleShortVersionString"') && swift.includes('"State folder"') && swift.includes('"Reset"') && !swift.includes("orderFrontStandardAboutPanel")],
  ["Swift stores open menu session rows", swift.includes("sessionMenuItems")],
  ["Swift refreshes open menu rows", swift.includes("refreshOpenMenuRows")],
  ["Menu widths use pure measured layout and freeze until close", swift.includes("struct MenuWidthMeasurements") && swift.includes("screenVisibleWidth * 0.4") && swift.includes("let measuringOpening = !menuLayoutFrozen") && swift.includes("menuLayoutFrozen = false") && swift.includes("menu.minimumWidth = sessionMenuWidth") && swift.includes("field.cell?.cellSize.width") && swift.includes("reconcileMenuWidth(menu)") && !swift.includes("static let menuWidth:")],
  ["Swift groups and sorts using pure sections with frozen open order", swift.includes("SessionMenuRules.sections(snapshots, grouping:") && swift.includes("SessionGroupHeaderView") && swift.includes("SessionMenuRules.extendingOrder") && swift.includes("menuOpeningSorting")],
  ["Swift displays thread names in session rows", swift.includes("threadName") && swift.includes("defaultThreadName") && swift.includes("session.threadName")],
  ["Swift lets session row width drive thread name truncation", swift.includes("lineBreakMode = .byTruncatingTail") && swift.includes("row.configure(name: sessionName(for: session)") && swift.includes("titleRight - titleX")],
  ["Swift reads Codex thread metadata overlay", swift.includes("ThreadMetadataStore") && swift.includes("refreshThreadMetadata")],
  ["Swift derives persistent V2 subagent state from SQLite and transcript", swift.includes("subagentThreads(for:") && swift.includes("TranscriptTurnStore") && swift.includes("refreshV2SubagentStates") && swift.includes("SessionStateRules.shouldPresentV2Subagent")],
  ["Swift hides archived threads from lead and menu", swift.includes("func isDisplayableSession") && swift.includes("!isArchivedThread(session)")],
  ["Swift removes permanently deleted threads from state, lead, menu, and sounds", swift.includes("DeletedThreadStore") && swift.includes("removeDeletedSessions") && swift.includes("!isDeletedThread(session)") && swift.includes("!isDeletedThread($0.value)")],
  ["Swift hides commit-message sessions from lead and menu", swift.includes("func isDisplayableSession") && swift.includes('session.sessionKind != "commit-message"') && swift.split("filter { isDisplayableSession($0) }").length === 3],
  ["Swift hides unpersisted sessions from lead and menu", swift.includes("func isSuppressedSession") && swift.includes("!isSuppressedSession(session)")],
  ["Swift excludes unpersisted sessions from completion sounds", swift.includes("func notificationSnapshots") && swift.includes("!isSuppressedSession($0.value)")],
  ["Swift reads session index independently from SQLite metadata", swift.includes("SessionIndexStore(path: sessionIndexPath)") && swift.includes("indexedSessionIds")],
  ["Swift settles archived active sessions to done", swift.includes("applyArchivedThreadOverlay") && swift.includes("markArchivedSessionDone")],
  ["Swift supports idle timeout in Settings", swift.includes('row("Hide idle after", .hideIdle)') && swift.includes("hideIdleAfter")],
  ["Swift supports idle visibility through seven days", swift.includes('title: "12 hours", value: 43200') && swift.includes('title: "24 hours", value: 86400') && swift.includes('title: "7 days", value: SessionStateRules.sessionRetentionAfter')],
  ["Swift separates menu visibility from seven-day state retention", swift.includes("SessionStateRules.shouldHideSession(") && swift.includes("SessionStateRules.sessionRetentionAfter") && swift.includes("func cleanupDeadSessions()") && !swift.includes("restingSessionPruneAfter: hideIdleAfter")],
  ["Swift does not force an expired session into an empty menu", !swift.includes("if filtered.isEmpty") && !swift.includes("return [fallback]")],
  ["Swift does not treat transient ChatGPT view activity as Side Chat closure", !swift.includes("ChatGPTActivityLogMonitor") && !swift.includes("isClosedSideChatSession") && !swift.includes("thread_stream_view_activity_changed")],
  ["Swift hides resting Side Chat rows after five minutes without deleting state", swift.includes("sideChatRestingMenuHideAfter") && swift.includes("5 * 60") && swift.includes("isHiddenSideChatMenuSession") && swift.includes('== "Side Chat"')],
  ["Session clicks open indexed IDs in the App regardless of source", sessionClick.includes("threadMetadataStore.containsThread(threadId)") && sessionClick.includes("codex://threads/") && sessionClick.includes("NSWorkspace.shared.open(url)")],
  ["Session clicks do not use terminal or stored target fallbacks", !/focusTarget\(|openFallbackTarget\(|openApplication\(/.test(sessionClick) && sessionClick.includes("isDeletedThread(session)") && sessionClick.includes("else { return }")],
  ["Swift parses focus target", swift.includes("struct FocusTarget") && swift.includes("focusTarget")],
  ["Swift supports process fallback focus", swift.includes("isCodexDesktopProcess")],
  ["Swift shows only CLI surface labels", swift.includes("SessionMenuRules.surfaceTag(provider:") && swift.includes('isCLI: surfaceTag(for: session) == "CLI"') && !swift.includes('return "APP"')],
  ["Swift retains internal compacting while presenting Running", swift.includes("case compacting") && swift.includes('case "thinking", "tool", "compacting", "subagent"')],
  ["Swift supports user-input requests", swift.includes('case needsInput = "needs_input"') && swift.includes('SessionMenuRules.status(state: state.rawValue)') && swift.includes('"Needs input"')],
  ["Swift renders user-input requests without a timer", swift.includes('let startedAt = state == .thinking || state == .tool || state == .compacting ?') && swift.includes('presentationStartedAt(for: lead) : 0')],
  ["Swift uses shared orange input dots", swift.includes('case .needsInput: return .orange') && swift.includes('case .orange: return .systemOrange')],
  ["Swift performs background startup hook repair", swift.includes("scheduleStartupHookRepair") && swift.includes("DispatchQueue.global")],
  ["Swift can reinstall hooks from app bundle", swift.includes("install-agent-statusbar.js") && swift.includes("runHookInstaller")],
  ["Swift startup hook repair does not persist success signatures", !swift.includes("writeInstallSignature") && !swift.includes("appInstallRecordPath")],
  ["Swift cleans corrupt session files", swift.includes("removeCorruptSessionFile")],
  ["Swift uses pid liveness for effective state without immediate cleanup", swift.includes("pidAlive") && swift.includes("effectiveState(for session") && !swift.includes("pidAlive: livePid")],
  ["Swift supports idle auto exit", swift.includes("autoExitDelay") && swift.includes("evaluateAutoExit")],
  ["Swift does not age live thinking into idle by quiet timeout", !swift.includes("quietThinkingAfter") && !swift.includes("quietAge")],
  ["Swift keeps tool active until PostToolUse instead of visible timeout downgrade", !swift.includes("state == .tool, session.visibleUntilMs > 0")],
  ["Swift does not introduce a long-running tool state", !swift.includes("case toolLongRunning") && !swift.includes("\"toolLongRunning\"")],
  ["Running dots never use tool-duration warnings", !swift.includes("isLongRunningTool") && !swift.includes("activeIconWarning") && swift.includes("StatusBarIconRules.opacity(tone: defaultIconTone, frame: frame)")],
  ["Swift has surface-aware desktop liveness", swift.includes("isDesktopSession(") && swift.includes("codexDesktopProcessExists()")],
  ["Swift does not use desktop pid as session liveness", swift.includes("!isDesktopSession(session) && session.pid > 0")],
  ["Swift uses Codex process fallback consistently for desktop liveness", swift.includes("func isDesktopSession") && swift.includes("return isCodexDesktopProcess(pid: session.pid)")],
  ["Swift treats compacting and tools as active priority", swift.includes("case .thinking, .tool, .compacting")],
  ["Writer preserves existing tool timer semantics", writer.includes("if (!startedAt) startedAt = now") && writer.includes("if (!startedAt) startedAt = afterWaitNow")],
  ["Writer uses Thinking label consistently", writer.includes('"Thinking"') && !writer.includes('"Thinking..."') && !writer.includes('"Codex thinking"')],
  ["Writer keeps unknown tool fallback at event layer", writer.includes('labelForTool(toolName) || "Using tool"') && !writer.includes('return labels[toolName] || "Using tool"')],
  ["Writer keeps request_user_input pending across asynchronous tool work", writer.includes('toolName === "request_user_input"') && writer.includes("pendingUserInputs") && writer.includes("toolUseIdFor(payload)") && writer.includes("removePendingUserInput")],
  ["Writer derives display fields from single-session status facts", writer.includes("function deriveVisibleState") && writer.includes("statusFacts: facts")],
  ["Writer classifies commit-message sessions from the fixed prompt", writer.includes("sessionKindForPrompt(payload.prompt)") && fs.readFileSync("scripts/lib/session-kind.js", "utf8").includes("COMMIT_MESSAGE_PROMPT_PREFIX")],
  ["Writer distinguishes Guardian from ordinary subagents", writer.includes('"Guardian"') && writer.includes('"Subagent"') && writer.includes('function subagentKindFor')],
  ["Writer recognizes subagent payload ownership", writer.includes("function isSubagentPayload") && writer.includes("payload.agent_id || payload.agent_type")],
  ["Writer does not treat SubagentStop as session Stop", writer.includes('case "SubagentStop"') && writer.includes("stopSubagent(facts, payload)") && !writer.includes('case "Stop":\n    case "SubagentStop"')],
  ["Writers persist session_index thread names", writer.includes("latestThreadName(sessionId)") && lifecycleWriter.includes("latestThreadName(sessionId)")],
  ["Writers remove sessions without persistence signals", writer.includes("shouldSuppressSession") && writer.includes("fs.rmSync(statePathFor(sessionId)") && lifecycleWriter.includes("shouldSuppressSession") && lifecycleWriter.includes("fs.rmSync(statePath")],
  ["Session suppression depends only on transcript and session index", visibilityRules.includes("transcriptPath") && visibilityRules.includes("isInSessionIndex") && !visibilityRules.includes("project") && !visibilityRules.includes("Unknown")],
  ["Session index resolver labels Side Chat sessions", fs.readFileSync("scripts/lib/session-index.js", "utf8").includes('"Side Chat"') && fs.readFileSync("scripts/lib/session-index.js", "utf8").includes("hasSideChatPromptHistory")],
  ["Writer preserves transcript path for interrupt recovery", writer.includes("transcript_path") && writer.includes("prev.transcript")],
  ["Swift uses transcript terminal events for active-state recovery", swift.includes("transcriptTerminalState") && swift.includes("TranscriptStateRules.terminalState")],
  ["Swift avoids high-frequency status item animation", !swift.includes("Timer(timeInterval: 0.12")],
  ["Swift keeps the 0.4 second polling interval", swift.includes("let pollInterval: TimeInterval = 0.4")],
  ["Swift gates tick work through pure polling rules", swift.includes("PollingRules.decision(") && swift.includes("let sessionsChanged = reloadSessions()")],
  ["Swift limits maintenance work to five second intervals", swift.includes("let maintenanceInterval: TimeInterval = 5") && swift.includes("PollingRules.maintenanceIsDue(")],
  ["Swift caches Codex Desktop detection", swift.includes("TimedBooleanCache") && swift.includes("var cache = codexDesktopProcessCache") && swift.includes("cache.resolve(") && swift.includes("codexDesktopProcessCache = cache")],
  ["Swift caches process-based desktop session inference", swift.includes("desktopSessionProcessCaches") && swift.includes("desktopSessionProcessCaches[pid]") && swift.includes("cache.resolve(")],
  ["Swift passes one Codex liveness snapshot through evaluation", swift.includes("func evaluate(codexRunning: Bool)") && swift.includes("func cleanupDeadSessions()") && swift.includes("func evaluateAutoExit(codexRunning: Bool)")],
  ["Swift refreshes open menu rows at most once per wall second", swift.includes("menuTimerSecondChanged") && swift.includes("lastObservedMenuSecond")],
  ["Swift uses standard status item menu binding", swift.includes("statusItem.menu = statusMenu") && !swift.includes("@objc func statusItemClicked")],
  ["Swift assigns a stable bundle-independent status item identity", swift.includes('private static let mainStatusItemAutosaveName = "main-status-item-v1"') && swift.includes("statusItem.autosaveName = Self.mainStatusItemAutosaveName") && !swift.includes("io.github.pg408.codexstatusbar.status-item")],
  ["Swift requests status item visibility only during initialization", swift.includes("width: NSStatusItem.squareLength") && swift.split("statusItem.isVisible = true").length === 2],
  ["Swift sizes the active status item from displayed content", swift.includes("statusTitleLayout(label: label, timer: displayedTimer, sessionName: parts.sessionName)") && swift.includes("applyStatusImage(image, width: layout.itemWidth") && swift.includes("if statusItem.length != width") && !swift.includes("statusItem.length = NSStatusItem.variableLength")],
  ["Swift measures the current status text and timer", swift.includes("measuredTextWidth(label)") && swift.includes("measuredTextWidth(timer)") && swift.includes("statusTimerSafetyPadding")],
  ["Swift keeps a six-point text-to-timer gap", swift.includes("let statusTextTimerGap: CGFloat = 6")],
  ["Swift removes grouped status width reservations", !swift.includes("statusWidthGroupLabels") && !swift.includes("measuredMaxStatusTextWidth") && !swift.includes("timerWidthSampleSeconds")],
  ["Swift renders active status through one rasterized image", swift.includes("StatusItemBitmapRenderer") && swift.includes("statusBitmapRenderer.image(") && swift.includes("button.imagePosition = .imageOnly")],
  ["Swift does not attach custom views to the status button", !swift.includes("statusIconView") && !swift.includes("statusTextField") && !swift.includes("statusTimerField") && !swift.includes("installStatusSubviews(in: button)")],
  ["Bitmap renderer left-aligns status text and right-aligns timer", swift.includes("alignment: .left") && swift.includes("alignment: .right") && swift.includes("content.labelRect") && swift.includes("content.timerRect")],
  ["Swift exposes active status through accessibility", swift.includes("setAccessibilityLabel") && swift.includes("setAccessibilityValue")],
  ["Swift rasterizes status text in the menu bar appearance", swift.includes("button.effectiveAppearance.performAsCurrentDrawingAppearance")],
  ["Swift refreshes the initial bitmap after status item registration", swift.includes("scheduleInitialStatusAppearanceRefresh") && swift.includes("DispatchQueue.main.async")],
  ["Swift collapses resting status without session name to icon only", swift.includes("if parts.iconOnly") && swift.includes('sessionName.isEmpty && (resting || (!showStatusText && !showTimer))')],
  ["Swift does not collapse active timer layout just because timer text is empty", swift.includes("(!showStatusText && !showTimer)") && !swift.includes("!showStatusText && (!showTimer || timer.isEmpty)")],
  ["Session name defaults off and persists in Settings", swift.includes("var showSessionName = false") && swift.includes('row("Session name", .sessionName, toggle: true)') && swift.includes('defaults.bool(forKey: "showSessionName")') && swift.includes('UserDefaults.standard.set(showSessionName, forKey: "showSessionName")')],
  ["Session name shares completion truncation and pure title geometry", swift.includes('StatusBarTitleRules.truncatedName(name)') && swift.includes("StatusBarTitleRules.layout(") && swift.includes("content.sessionNameRect")],
  ["Completion left click shares row activation while other clicks retain native menu", swift.includes("NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown])") && swift.includes("event.window === window") && swift.includes("event.modifierFlags.contains(.option)") && swift.includes("event.modifierFlags.contains(.control)") && swift.includes("return handled ? nil : event") && swift.includes("NSEvent.removeMonitor(monitor)") && swift.includes("self?.activateSession(id)")],
  ["Swift configures status button image scaling", swift.includes("button.imageScaling = .scaleProportionallyDown")],
  ["Menu bar prefers runtime templates while rows retain original icons", swift.includes('template ?? applicationIcons.menuBarImage(provider: provider)') && swift.includes('sourceIcon: applicationIcons.image(provider: session.provider)') && swift.includes('menuBarTemplateImage(provider: provider)') && swift.includes('button.observe(\\.effectiveAppearance') && swift.includes('statusIconForeground().rawValue')],
  ["Build no longer bundles unused Codex templates", !buildScript.includes('cp assets/status-icons/codexTemplate')],
  ["Default shares row dot rules and updates animation frames", swift.includes('SessionMenuRules.status(state: state, unread: unread).tone') && swift.includes('StatusBarIconRules.animationInterval') && swift.includes('frameIndex = (frameIndex + 1) % 16')],
  ["System icon color option is fully removed", !swift.includes("iconSystem") && !swift.includes("Use system icon color") && !swift.includes("toggleIconColor") && !readme.includes("Use system icon color") && !visualStatusDocs.includes("Use system icon color")],
  ["Swift does not kill duplicate instances on app entry", !swift.includes("terminateDuplicateInstances")],
  ["Swift schedules startup self repair off the launch path", swift.includes("scheduleStartupHookRepair") && swift.includes("DispatchQueue.global")],
  ["Swift auto exit avoids full process-table scans", swift.includes("NSWorkspace.shared.runningApplications") && !swift.includes('process.arguments = ["-axo", "command="]')],
  ["Swift avoids wait-before-read pipe deadlocks", !swift.includes("process.waitUntilExit()\n            let data = pipe.fileHandleForReading.readDataToEndOfFile()")],
  ["Run script avoids forced duplicate open", !fs.readFileSync("script/build_and_run.sh", "utf8").includes("open -g -n")],
  ["Build script owns the stable bundle identifier", buildBundleIdentifier === ["gaobo", "gl", "agent-status-bar"].join(".") && buildScript.split(buildBundleIdentifier).length === 2 && !runScript.includes(buildBundleIdentifier)],
  ["Run script reads the built bundle identifier after building", runScript.includes('BUNDLE_ID="$(/usr/libexec/PlistBuddy -c \'Print :CFBundleIdentifier\' "$APP_BUNDLE/Contents/Info.plist")"') && runScript.indexOf("./build.sh") < runScript.indexOf("BUNDLE_ID=") && runScript.includes('subsystem == \\"$BUNDLE_ID\\"')],
  ["Docs mention Sessions menu", readme.includes("Sessions Menu") || docs.includes("Sessions Menu")],
  ["Docs mention hide idle behavior", readme.includes("Hide idle sessions") || docs.includes("Hide idle sessions")],
  ["Docs mention click focus boundary", readme.includes("click") || docs.includes("click")],
  ["Docs mention Desktop thread deeplink", docs.includes("codex://threads/<sessionId>")],
];

const failed = checks.filter(([, ok]) => !ok);
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

if (failed.length > 0) {
  process.exit(1);
}
