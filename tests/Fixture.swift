import AppKit

// A harmless GUI test process. No windows, files, web requests or user applications.
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let directory = URL(fileURLWithPath: CommandLine.arguments[1])
let started = Date()
Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in
    let show = directory.appending(path: "show")
    if FileManager.default.fileExists(atPath: show.path) {
        try? FileManager.default.removeItem(at: show)
        app.unhideWithoutActivation()
    }
    try? (app.isHidden ? "hidden" : "visible").write(to: directory.appending(path: "visibility"),
                                                    atomically: true, encoding: .utf8)
    if Date().timeIntervalSince(started) > 30 { app.terminate(nil) }
}
app.run()
