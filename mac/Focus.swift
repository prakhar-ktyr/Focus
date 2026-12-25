import SwiftUI
import UniformTypeIdentifiers

@main
enum Focus {
    static func main() {
        if CommandLine.arguments.dropFirst().first == Setup.origin {
            MenuApp.main()
        } else {
            SetupApp.main()
        }
    }
}

struct Snapshot: Codable {
    struct Session: Codable {
        let started: Double
        let ends: Double
        let pausedAt: Double?
    }
    let title: String
    let note: String
    let until: Double
    let session: Session?
    // Where a ten-minute session would lock until, for companions before Focus 0.3.
    let proposedEnd: Double?
    // The most recent session length and its lock end, from Focus 0.3.
    let minutes: Double?
    let plannedEnd: Double?
    let apps: [String]?
    // Apps the running task opens until its timer ends.
    let opened: AppPolicy.Opening?
    // Weekday and weekend hours from Focus 0.4 and earlier, or the coming windows from 0.5.
    let schedule: AppPolicy.Schedule?
    let windows: [AppPolicy.Window]?
    // The dashboard's own words for protection and for Start, and the Chrome profile.
    let status: String?
    let promise: String?
    let profile: String?

    static func date(_ milliseconds: Double) -> Date {
        Date(timeIntervalSince1970: milliseconds / 1000)
    }
}

// Chrome owns the lifetime of this process. Only framed JSON goes to stdout.
final class Bridge: ObservableObject {
    @Published var snapshot: Snapshot?
    @Published var appStatus = "Waiting for settings"
    private let launcher = GuardLauncher()
    // Control messages name a type. Snapshots have none.
    private struct Control: Decodable { let type: String? }

    init() {
        launcher.changed = { [weak self] outcome in self?.report(outcome) }
        send("ready", fields: ["version":2])
        DispatchQueue.global(qos: .userInitiated).async {
            while let header = Self.read(4) {
                let count = Int(header.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
                guard (1...131072).contains(count), let bytes = Self.read(count) else { break }
                DispatchQueue.main.async { self.receive(bytes) }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    private func receive(_ bytes: Data) {
        if let type = (try? JSONDecoder().decode(Control.self, from: bytes))?.type {
            if type == "pick" { chooseApp() }
            if type == "disconnect" { disconnect() }
            return
        }
        guard let next = try? JSONDecoder().decode(Snapshot.self, from: bytes) else {
            // A newer extension can send settings this build can't read.
            appStatus = "Update Focus.app"
            send("synced", fields: ["guard": false, "reason": "This Focus.app is older than the extension."])
            return
        }
        snapshot = next
        guard let apps = next.apps, next.schedule != nil || next.windows != nil else {
            appStatus = "Reload the updated Chrome extension"
            send("synced", fields: ["guard":false])
            return
        }
        let policy = AppPolicy(apps: apps, until: next.until, schedule: next.schedule, windows: next.windows,
                               owner: getpid(), profile: next.profile, opened: next.opened)
        launcher.update(policy) { self.report($0) }
    }

    private func report(_ outcome: GuardLauncher.Outcome) {
        switch outcome {
        case .ready:
            appStatus = snapshot?.apps?.isEmpty ?? true ? "Websites only" : "App protection connected"
            send("synced", fields: ["guard": true])
        case .failed:
            appStatus = "App protection unavailable"
            send("synced", fields: ["guard": false])
        case .otherProfile:
            appStatus = "Another profile is connected"
            send("synced", fields: ["guard": false, "reason":
                "Another Chrome profile is using Focus.app. Disconnect it there, then reconnect here."])
        }
    }

    private func disconnect() {
        guard let current = snapshot, current.until <= Date().timeIntervalSince1970 * 1000 else { return }
        // With no apps, the helper has nothing to enforce and quits.
        let policy = AppPolicy(apps: [], until: 0, schedule: current.schedule, windows: current.windows,
                               owner: getpid(), profile: current.profile)
        launcher.update(policy) { outcome in
            // Another profile's rules are not this profile's to clear.
            if outcome == .failed { self.report(.failed) } else { self.send("disconnected") }
        }
    }

    private func chooseApp() {
        let panel = NSOpenPanel()
        panel.title = "Add a Mac app to Focus"
        panel.prompt = "Add to list"
        panel.allowedContentTypes = [.applicationBundle]
        panel.directoryURL = URL(fileURLWithPath: "/Applications")
        panel.allowsMultipleSelection = false
        NSApp.activate(ignoringOtherApps: true)
        guard panel.runModal() == .OK, let url = panel.url, let id = Bundle(url:url)?.bundleIdentifier else { return }
        send("picked", fields:["id":id,"name":url.deletingPathExtension().lastPathComponent])
    }

    private static func read(_ count: Int) -> Data? {
        var data = Data()
        while data.count < count {
            guard let part = try? FileHandle.standardInput.read(upToCount: count - data.count),
                  !part.isEmpty else { return nil }
            data.append(part)
        }
        return data
    }

    func send(_ type: String, fields: [String:Any] = [:]) {
        var message = fields
        message["type"] = type
        guard let bytes = try? JSONSerialization.data(withJSONObject:message) else { return }
        var size = UInt32(bytes.count)
        var packet = Data(bytes: &size, count: 4)
        packet.append(bytes)
        try? FileHandle.standardOutput.write(contentsOf: packet)
    }
}

// Chrome starts Focus.app as its companion, so opening the app again only reopens it.
// Show setup then, as opening it does when Chrome isn't connected.
final class MenuDelegate: NSObject, NSApplicationDelegate {
    private var setup: NSWindow?

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if setup == nil {
            let window = NSWindow(contentViewController: NSHostingController(rootView: SetupView { [weak self] in
                self?.setup?.close()
            }))
            window.title = "Set up Focus"
            window.styleMask = [.titled, .closable]
            window.isReleasedWhenClosed = false
            setup = window
        }
        setup?.center()
        NSApp.activate(ignoringOtherApps: true)
        setup?.makeKeyAndOrderFront(nil)
        return false
    }
}

struct MenuApp: App {
    @NSApplicationDelegateAdaptor(MenuDelegate.self) private var delegate
    @StateObject private var bridge = Bridge()

    var body: some Scene {
        MenuBarExtra {
            Panel(bridge: bridge)
        } label: {
            Image(systemName: (bridge.snapshot?.until ?? 0) > 0 ? "lock.circle.fill" : "scope")
                .accessibilityLabel("Focus")
        }
        .menuBarExtraStyle(.window)
    }
}

struct Panel: View {
    @ObservedObject var bridge: Bridge
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("Focus", systemImage: "scope").font(.headline)
                Spacer()
                Text(bridge.appStatus).foregroundStyle(.secondary).font(.caption)
            }
            if let s = bridge.snapshot {
                let protected = s.until > Date().timeIntervalSince1970 * 1000
                Label(s.status ?? (protected ? "Protected until " + Self.time(s.until) : "Protection off"),
                      systemImage: protected ? "lock.fill" : "lock.open")
                    .font(.callout.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10).background(.green.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                Text(s.title.isEmpty ? (s.session == nil ? "No tasks yet" : "What’s next?") : s.title)
                    .font(.title3.weight(.semibold)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                if !s.note.isEmpty {
                    Text(s.note).foregroundStyle(.secondary).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                }
                if let session = s.session {
                    if let pausedAt = session.pausedAt {
                        // Resume gives back the study time that was left when the break began.
                        let left = max(1, Int(((session.ends - pausedAt) / 60000).rounded(.up)))
                        Text("On a break").font(.title2)
                        Text(s.promise ?? "Resume anytime to finish the last " + Self.length(left) + ".")
                            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    } else {
                        let started = Snapshot.date(session.started)
                        Text(timerInterval: started...max(started, Snapshot.date(session.ends)),
                             countsDown: true).monospacedDigit().font(.title2)
                    }
                    HStack {
                        Button(session.pausedAt == nil ? "Take a break" : "Resume") {
                            bridge.send(session.pausedAt == nil ? "pause" : "resume")
                        }
                        Spacer()
                        Button("Stop timer") { bridge.send("stop") }
                    }
                } else if !s.title.isEmpty {
                    let minutes = Int(s.minutes ?? 10)
                    Text(s.promise ?? Self.promise(until: s.until, end: s.plannedEnd ?? s.proposedEnd ?? s.until))
                        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    Button { bridge.send("start", fields: ["minutes": minutes]) } label: {
                        Text("Start " + Self.length(minutes)).frame(maxWidth: .infinity)
                    }.buttonStyle(.borderedProminent).controlSize(.large)
                }
            } else {
                ProgressView("Connecting to Chrome…")
            }
            Divider()
            HStack {
                Button("Open Focus") { bridge.send("dashboard") }
                Spacer()
                if bridge.snapshot?.until == 0 {
                    Button("Disconnect…") { confirmDisconnect() }.buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
        }.padding(18).frame(width: 310).tint(Color(red: 0.08, green: 0.39, blue: 0.29))
    }
    private func confirmDisconnect() {
        let alert = NSAlert()
        alert.messageText = "Disconnect Focus from Chrome?"
        alert.informativeText = "Focus stops hiding apps and leaves the menu bar. "
            + "You can connect it again in Focus, under Protected hours."
        alert.addButton(withTitle: "Disconnect")
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertFirstButtonReturn { bridge.send("hide") }
    }
    private static func time(_ ms: Double) -> String {
        AppPolicy.until(Snapshot.date(ms))
    }
    // What pressing Start means for the ban list, for extensions that don't say.
    private static func promise(until: Double, end: Double) -> String {
        guard until > Date().timeIntervalSince1970 * 1000 else {
            return "Starting activates your ban list until " + time(end) + ". No early unlock."
        }
        // Protection that is already on can outlast the session, such as an all-day block.
        if (end / 60000).rounded(.down) <= (until / 60000).rounded(.down) {
            return "Protection is already on until " + time(until) + ", so starting only runs the timer."
        }
        return "Starting extends protection to " + time(end) + ". No early unlock."
    }
    private static func length(_ minutes: Int) -> String {
        [minutes / 60 > 0 ? "\(minutes / 60) hr" : nil, minutes % 60 > 0 ? "\(minutes % 60) min" : nil]
            .compactMap { $0 }.joined(separator: " ")
    }
}
