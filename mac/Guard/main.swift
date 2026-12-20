import AppKit

// LaunchServices runs this helper independently of the Chrome native messaging pipe.
// It never quits another app, manipulates its data or requires Accessibility access.
final class AppGuard: NSObject, NSApplicationDelegate {
    private var policy: AppPolicy?
    private var status: NSStatusItem?
    private var lastStatus = ""
    private var timer: Timer?
    private var pending = false
    private let workspace = NSWorkspace.shared
    private let file = URL(fileURLWithPath: CommandLine.arguments[1])

    func applicationDidFinishLaunching(_ notification: Notification) {
        for event in [NSWorkspace.didActivateApplicationNotification,
                      NSWorkspace.didUnhideApplicationNotification,
                      NSWorkspace.didLaunchApplicationNotification,
                      NSWorkspace.didWakeNotification,
                      NSWorkspace.activeSpaceDidChangeNotification] {
            workspace.notificationCenter.addObserver(self, selector: #selector(workspaceChanged(_:)), name: event, object: nil)
        }
        // Covers activation races, window restoration and newly synchronised settings.
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.refresh() }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        refresh()
    }

    @objc private func workspaceChanged(_ notification: Notification) {
        // Hiding one window can activate another. Coalesce notifications off the call stack.
        guard !pending else { return }
        pending = true
        DispatchQueue.main.async {
            self.pending = false
            self.refresh()
        }
    }

    private func refresh() {
        guard let data = try? Data(contentsOf: file),
              let rules = try? JSONDecoder().decode(AppPolicy.self, from: data),
              rules.needed else {
            NSApp.terminate(nil)
            return
        }
        policy = rules
        let end = rules.end(at: Date())
        updateIndicator(rules, end: end)
        guard end != nil else { return }
        for app in workspace.runningApplications where app.activationPolicy == .regular && !app.isHidden {
            guard let id = app.bundleIdentifier,
                  rules.contains(id: id, name: app.localizedName ?? "") else { continue }
            // Do not close tabs, kill background transfers or discard unsaved work.
            if !app.hide() && app.isActive {
                workspace.runningApplications.first { $0.bundleIdentifier == "com.apple.finder" }?
                    .activate(options: [.activateIgnoringOtherApps])
            }
        }
    }

    private func updateIndicator(_ rules: AppPolicy, end: Date?) {
        // The companion already shows status while Chrome is connected.
        if NSRunningApplication(processIdentifier: rules.owner)?.bundleIdentifier == "com.prakharktyr.focus" {
            if let status { NSStatusBar.system.removeStatusItem(status) }
            status = nil
            lastStatus = ""
            return
        }
        let detail = rules.status(at: Date())
        guard detail != lastStatus else { return }
        lastStatus = detail
        let item = status ?? NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status = item
        item.button?.image = NSImage(systemSymbolName: "shield.lefthalf.filled", accessibilityDescription: "Focus")
        let menu = NSMenu()
        menu.addItem(withTitle: detail, action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Open Chrome to manage Focus", action: #selector(openChrome), keyEquivalent: "").target = self
        // Chrome starts app protection again when it reconnects to Focus.
        if end == nil {
            menu.addItem(withTitle: "Quit until Chrome reconnects", action: #selector(quit), keyEquivalent: "").target = self
        }
        item.menu = menu
    }

    @objc private func openChrome() {
        guard let chrome = workspace.urlForApplication(withBundleIdentifier: "com.google.Chrome") else { return }
        workspace.openApplication(at: chrome, configuration: NSWorkspace.OpenConfiguration())
    }

    @objc private func quit() {
        if policy?.end(at: Date()) == nil { NSApp.terminate(nil) }
    }
}

guard CommandLine.arguments.count >= 2 else { exit(1) }
let delegate = AppGuard()
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
application.delegate = delegate
application.run()
