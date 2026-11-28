import Foundation

final class DeletedThreadStore {
    private let path: String
    private var lastMTime: Date?
    private var cachedIds: Set<String> = []

    init(path: String) {
        self.path = path
    }

    func sessionIds() -> Set<String> {
        let fm = FileManager.default
        guard let attrs = try? fm.attributesOfItem(atPath: path),
              let mtime = attrs[.modificationDate] as? Date else {
            lastMTime = nil
            cachedIds.removeAll()
            return []
        }
        if mtime == lastMTime {
            return cachedIds
        }

        guard let data = fm.contents(atPath: path),
              let ids = SessionVisibilityRules.deletedSessionIds(from: data) else {
            return cachedIds
        }
        lastMTime = mtime
        cachedIds = ids
        return cachedIds
    }
}
