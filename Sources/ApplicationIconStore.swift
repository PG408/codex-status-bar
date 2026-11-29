import AppKit

final class ApplicationIconStore {
    private var images: [String: NSImage] = [:]
    private var unavailable: Set<String> = []
    private var menuBarImages: [String: NSImage] = [:]
    private(set) var menuBarSourceBounds: [String: NSRect] = [:]
    private var templates: [String: NSImage] = [:]
    private var unavailableTemplates: Set<String> = []
    private(set) var templateSourceBounds: [String: NSRect] = [:]
    private let load: (String) -> NSImage?
    private let loadTemplate: (StatusBarIconRules.TemplateResource) -> NSImage?

    init(load: @escaping (String) -> NSImage? = { bundleId in
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { return nil }
        return NSWorkspace.shared.icon(forFile: url.path).copy() as? NSImage
    }, loadTemplate: @escaping (StatusBarIconRules.TemplateResource) -> NSImage? = { resource in
        for bundleId in [resource.bundleId] + resource.fallbackBundleIds {
            guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { continue }
            let resources = app.appendingPathComponent("Contents/Resources", isDirectory: true)
            for filename in resource.filenames {
                if let image = NSImage(contentsOf: resources.appendingPathComponent(filename)), image.isValid { return image }
            }
        }
        return nil
    }) {
        self.load = load
        self.loadTemplate = loadTemplate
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

    func menuBarImage(provider: String) -> NSImage? {
        let bundleId = SessionMenuRules.applicationBundleId(provider: provider)
        if let image = menuBarImages[bundleId] { return image }
        guard let source = image(provider: provider) else { return nil }
        var bounds: NSRect
        let result: NSImage
        if let cropped = Self.cropped(source) {
            bounds = cropped.bounds
            result = cropped.image
        } else {
            bounds = ApplicationIconGeometryRules.fallbackBounds
            result = Self.fallbackImage(source)
        }
        result.isTemplate = false
        menuBarSourceBounds[bundleId] = bounds
        menuBarImages[bundleId] = result
        return result
    }

    func menuBarTemplateImage(provider: String) -> NSImage? {
        let resource = StatusBarIconRules.templateResource(provider: provider)
        if let image = templates[resource.bundleId] { return image }
        guard !unavailableTemplates.contains(resource.bundleId),
              let source = loadTemplate(resource), let cropped = Self.cropped(source) else {
            unavailableTemplates.insert(resource.bundleId)
            return nil
        }
        cropped.image.isTemplate = false
        templateSourceBounds[resource.bundleId] = cropped.bounds
        templates[resource.bundleId] = cropped.image
        return cropped.image
    }

    private static func cropped(_ source: NSImage) -> (image: NSImage, bounds: NSRect)? {
        guard let raster = raster(source), let data = raster.data else { return nil }
        let bytes = data.assumingMemoryBound(to: UInt8.self)
        guard let bounds = ApplicationIconGeometryRules.alphaBounds(width: raster.width, height: raster.height, alphaAt: { x, y in
            bytes[y * raster.bytesPerRow + x * 4 + 3]
        }) else { return nil }
        let rect = NSRect(x: bounds.minX * CGFloat(raster.width), y: bounds.minY * CGFloat(raster.height),
            width: bounds.width * CGFloat(raster.width), height: bounds.height * CGFloat(raster.height)).integral
        guard let image = raster.makeImage()?.cropping(to: rect) else { return nil }
        return (NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height)), bounds)
    }

    private static func raster(_ image: NSImage) -> CGContext? {
        guard image.isValid,
              let context = CGContext(data: nil, width: 256, height: 256, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        // 在较大的栅格上识别主体，保留裁剪精度，再由菜单栏按实际显示尺寸绘制。
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        image.draw(in: NSRect(x: 0, y: 0, width: 256, height: 256), from: .zero, operation: .sourceOver, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        return context
    }

    private static func fallbackImage(_ source: NSImage) -> NSImage {
        let inset = ApplicationIconGeometryRules.standardInset
        let rect = NSRect(x: source.size.width * inset, y: source.size.height * inset,
            width: source.size.width * (1 - 2 * inset), height: source.size.height * (1 - 2 * inset))
        return NSImage(size: NSSize(width: 16, height: 16), flipped: false) { target in
            source.draw(in: target, from: rect, operation: .sourceOver, fraction: 1)
            return true
        }
    }
}
