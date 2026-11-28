import AppKit

final class ApplicationIconStore {
    private var images: [String: NSImage] = [:]
    private var unavailable: Set<String> = []
    private var menuBarImages: [String: NSImage] = [:]
    private(set) var menuBarSourceBounds: [String: NSRect] = [:]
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

    func menuBarImage(provider: String) -> NSImage? {
        let bundleId = SessionMenuRules.applicationBundleId(provider: provider)
        if let image = menuBarImages[bundleId] { return image }
        guard let source = image(provider: provider) else { return nil }
        var bounds: NSRect
        let result: NSImage
        if let raster = Self.raster(source), let data = raster.data {
            let bytes = data.assumingMemoryBound(to: UInt8.self)
            bounds = ApplicationIconGeometryRules.alphaBounds(width: raster.width, height: raster.height) { x, y in
                bytes[y * raster.bytesPerRow + x * 4 + 3]
            } ?? ApplicationIconGeometryRules.fallbackBounds
            let crop = NSRect(x: bounds.minX * CGFloat(raster.width), y: bounds.minY * CGFloat(raster.height),
                width: bounds.width * CGFloat(raster.width), height: bounds.height * CGFloat(raster.height)).integral
            if let image = raster.makeImage()?.cropping(to: crop) {
                result = NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
            } else {
                bounds = ApplicationIconGeometryRules.fallbackBounds
                result = Self.fallbackImage(source)
            }
        } else {
            bounds = ApplicationIconGeometryRules.fallbackBounds
            result = Self.fallbackImage(source)
        }
        result.isTemplate = false
        menuBarSourceBounds[bundleId] = bounds
        menuBarImages[bundleId] = result
        return result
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
