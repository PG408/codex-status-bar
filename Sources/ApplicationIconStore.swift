import AppKit

final class ApplicationIconStore {
    private var images: [String: NSImage] = [:]
    private var unavailable: Set<String> = []
    private let load: (String) -> NSImage?

    init(load: @escaping (String) -> NSImage? = { bundleId in
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { return nil }
        return NSWorkspace.shared.icon(forFile: url.path).copy() as? NSImage
    }) {
        self.load = load
    }

    func image(provider: String) -> NSImage? {
        let bundleId = SessionMenuRules.applicationBundleId(provider: provider)
        if let image = images[bundleId] { return image }
        guard !unavailable.contains(bundleId) else { return nil }
        guard let image = load(bundleId) else {
            unavailable.insert(bundleId)
            return nil
        }
        image.size = NSSize(width: 16, height: 16)
        images[bundleId] = image
        return image
    }
}
