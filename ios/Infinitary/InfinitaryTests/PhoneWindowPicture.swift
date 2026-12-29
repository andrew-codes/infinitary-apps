import UIKit
import InfinitaryKit

/// A window as UIKit drew it, read pixel by pixel at points in the window, so a test reads what the eye sees.
struct PhoneWindowPicture {
    let image: UIImage
    let scale: CGFloat
    private let pixels: [UInt8]
    private let width: Int
    private let height: Int

    init(image: UIImage) {
        self.image = image
        scale = image.scale
        let cg = image.cgImage!
        width = cg.width; height = cg.height
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
        self.pixels = pixels
    }

    /// The red, green and blue of a pixel, each 0 to 1, at a point in the window.
    func color(x: CGFloat, y: CGFloat) throws -> (red: Double, green: Double, blue: Double) {
        let column = Int((x * scale).rounded(.down)), line = Int((y * scale).rounded(.down))
        guard (0..<width).contains(column), (0..<height).contains(line) else {
            throw PhoneError.refused("The point \(x), \(y) is outside the window")
        }
        let at = (line * width + column) * 4
        return (Double(pixels[at]) / 255, Double(pixels[at + 1]) / 255, Double(pixels[at + 2]) / 255)
    }

    /// The mean of a pixel's red, green and blue, 0 to 1, at a point in the window.
    func brightness(x: CGFloat, y: CGFloat) throws -> Double {
        let pixel = try color(x: x, y: y)
        return (pixel.red + pixel.green + pixel.blue) / 3
    }
}

extension UIWindow {
    func picture() -> PhoneWindowPicture {
        let format = UIGraphicsImageRendererFormat(for: traitCollection)
        let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
            drawHierarchy(in: bounds, afterScreenUpdates: true)
        }
        return PhoneWindowPicture(image: image)
    }
}
