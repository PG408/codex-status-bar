import Foundation

enum LegacyPreferenceMigrator {
    private static let legacyDomainNames = [
        "gaobo.gl.codex-status-bar",
        "io.github.pg408.codexstatusbar",
        "com.local.codexstatusbar",
    ]

    static func migrateIfNeeded(defaults: UserDefaults = .standard,
                                currentDomainName: String? = Bundle.main.bundleIdentifier) {
        guard let currentDomainName else { return }
        migrateIfNeeded(currentDomainName: currentDomainName,
                        readDomain: { defaults.persistentDomain(forName: $0) },
                        writeValue: { defaults.set($1, forKey: $0) })
    }

    // 测试注入临时 plist 存储，避免 macOS 偏好服务绕过 HOME 写入真实用户域。
    static func migrateIfNeeded(currentDomainName: String,
                                readDomain: (String) -> [String: Any]?,
                                writeValue: (String, Any) -> Void) {
        let currentDomain = readDomain(currentDomainName) ?? [:]
        guard PreferenceMigrationRules.migrationRequired(currentDomain: currentDomain) else {
            return
        }
        let legacyDomains = legacyDomainNames
            .filter { $0 != currentDomainName }
            .compactMap { readDomain($0) }
        let plan = PreferenceMigrationRules.makePlan(
            legacyDomains: legacyDomains,
            currentDomain: currentDomain
        )
        guard plan.shouldWriteMarker else { return }

        for key in plan.valuesToWrite.keys.sorted() {
            writeValue(key, plan.valuesToWrite[key]!)
        }
        writeValue(PreferenceMigrationRules.markerKey, PreferenceMigrationRules.migrationVersion)
    }
}
