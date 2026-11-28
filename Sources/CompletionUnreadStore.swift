import Foundation

final class CompletionUnreadStore {
    private let path: String
    init(path: String) { self.path = path }

    func load() -> [String: UnreadCompletion] {
        guard let data = FileManager.default.contents(atPath: path) else { return [:] }
        return (try? JSONDecoder().decode([String: UnreadCompletion].self, from: data)) ?? [:]
    }

    @discardableResult
    func save(_ unread: [String: UnreadCompletion]) -> Bool {
        do {
            try FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            try encoder.encode(unread).write(to: URL(fileURLWithPath: path), options: .atomic)
            return true
        } catch { return false }
    }
}
