import AppKit

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = context
        let f = CGFloat(pixels) / 1024
        context.cgContext.scaleBy(x: f, y: f)
        let path = NSBezierPath(roundedRect: NSRect(x: 96,y: 96,width: 832,height: 832),
                                xRadius: 184,yRadius: 184)
        NSGradient(starting: NSColor(srgbRed: 0.06,green: 0.28,blue: 0.21,alpha: 1),
                   ending: NSColor(srgbRed: 0.1,green: 0.52,blue: 0.36,alpha: 1))!
            .draw(in: path, angle: 90)
        NSColor.white.set()
        let arc = NSBezierPath()
        arc.appendArc(withCenter: NSPoint(x:512,y:512), radius:245, startAngle:84,endAngle:366)
        arc.lineWidth=66
        arc.lineCapStyle = .round
        arc.stroke()
        NSBezierPath(ovalIn: NSRect(x:421,y:421,width:182,height:182)).fill()
        context.flushGraphics()
        NSGraphicsContext.current = nil
        let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: folder.appending(path:name))
    }
}
