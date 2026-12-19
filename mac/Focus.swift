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
    let proposedEnd: Double
    // The most recent session length and its lock end, from Focus 0.3.
    let minutes: Double?
    let plannedEnd: Double?
    let apps: [String]?
    // Weekday and weekend hours from Focus 0.4 and earlier, or the coming windows from 0.5.
    let schedule: AppPolicy.Schedule?
    let windows: [AppPolicy.Window]?

    static func date(_ milliseconds: Double) -> Date {
        Date(timeIntervalSince1970: milliseconds / 1000)
    }
}

// Chrome owns the lifetime of this process. Only framed JSON goes to stdout.
final class Bridge: ObservableObject {
    @Published var snapshot: Snapshot?
    @Published var appStatus = "Waiting for settings"
    private let launcher = GuardLauncher()

    init() {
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
        if let message = try? JSONDecoder().decode([String:String].self, from: bytes) {
            if message["type"] == "pick" { chooseApp() }
            if message["type"] == "disconnect", let current = snapshot,
               current.until <= Date().timeIntervalSince1970 * 1000 {
                // With no apps, the helper has nothing to enforce and quits.
                let policy = AppPolicy(apps: [], until: 0, schedule: current.schedule, windows: current.windows,
                                       owner: getpid())
                launcher.update(policy) { ok in if ok { self.send("disconnected") } }
            }
            return
        }
        guard let next = try? JSONDecoder().decode(Snapshot.self, from: bytes) else { return }
        snapshot = next
        guard let apps = next.apps, next.schedule != nil || next.windows != nil else {
            appStatus = "Reload the updated Chrome extension"
            send("synced", fields: ["guard":false])
            return
        }
        let policy = AppPolicy(apps: apps, until: next.until, schedule: next.schedule, windows: next.windows,
                               owner: getpid())
        launcher.update(policy) { ok in
            self.appStatus = ok ? (apps.isEmpty ? "Websites only" : "App protection connected") : "App protection unavailable"
            self.send("synced", fields: ["guard":ok])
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

struct MenuApp: App {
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
                Label(protected ? "Protected until " + Self.time(s.until) : "Protection off",
                      systemImage: protected ? "lock.fill" : "lock.open")
                    .font(.callout.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10).background(.green.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                Text(s.title.isEmpty ? "No tasks yet" : s.title)
                    .font(.title3.weight(.semibold)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                if !s.note.isEmpty {
                    Text(s.note).foregroundStyle(.secondary).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                }
                if let session = s.session {
                    if let pausedAt = session.pausedAt {
                        // Resume gives back the time that was left when the break began.
                        let left = max(1, Int(((session.ends - pausedAt) / 60000).rounded(.up)))
                        Text("On a break · " + Self.length(left) + " left").foregroundStyle(.secondary)
                    } else {
                        Text(timerInterval: Snapshot.date(session.started)...Snapshot.date(session.ends),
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
                    Text(Self.promise(until: s.until, end: s.plannedEnd ?? s.proposedEnd))
                        .font(.caption).foregroundStyle(.secondary)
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
                    Button("Disconnect") { bridge.send("hide") }.buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
        }.padding(18).frame(width: 310).tint(Color(red: 0.08, green: 0.39, blue: 0.29))
    }
    private static func time(_ ms: Double) -> String {
        AppPolicy.until(Snapshot.date(ms))
    }
    // What pressing Start means for the ban list, given where a session would end.
    private static func promise(until: Double, end: Double) -> String {
        guard until > Date().timeIntervalSince1970 * 1000 else {
            return "Starting locks the ban list until " + time(end) + ". No early unlock."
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
