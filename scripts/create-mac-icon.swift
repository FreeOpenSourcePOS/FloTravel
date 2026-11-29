import AppKit

let size = 1024
let canvas = NSImage(size: NSSize(width: size, height: size), flipped: false) { _ in
    let tile = NSBezierPath(roundedRect: NSRect(x: 88, y: 88, width: 848, height: 848),
                            xRadius: 188, yRadius: 188)
    let bright = NSColor(srgbRed: 0.24, green: 0.33, blue: 1, alpha: 1)
    let deep = NSColor(srgbRed: 0.13, green: 0.21, blue: 0.81, alpha: 1)
    NSGradient(starting: bright, ending: deep)?.draw(in: tile, angle: -55)

    let plane = NSBezierPath()
    plane.move(to: NSPoint(x: 736, y: 751))
    plane.line(to: NSPoint(x: 584, y: 296))
    plane.line(to: NSPoint(x: 495, y: 489))
    plane.line(to: NSPoint(x: 292, y: 580))
    plane.close()
    plane.move(to: NSPoint(x: 736, y: 751))
    plane.line(to: NSPoint(x: 495, y: 489))
    plane.lineWidth = 40
    plane.lineJoinStyle = .round
    plane.lineCapStyle = .round
    NSColor.white.setStroke()
    plane.stroke()
    return true
}

let source = NSBitmapImageRep(data: canvas.tiffRepresentation!)!
let workspace = URL(fileURLWithPath: CommandLine.arguments[1])
let iconset = workspace.appendingPathComponent("FloTravel.iconset")
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = points * scale
        let image = NSImage(size: NSSize(width: pixels, height: pixels), flipped: false) { rect in
            NSGraphicsContext.current?.imageInterpolation = .high
            source.draw(in: rect)
            return true
        }
        let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
        let suffix = scale == 2 ? "@2x" : ""
        let output = iconset.appendingPathComponent("icon_\(points)x\(points)\(suffix).png")
        try bitmap.representation(using: .png, properties: [:])!.write(to: output)
    }
}
