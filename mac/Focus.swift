import SwiftUI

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

    static func date(_ milliseconds: Double) -> Date {
        Date(timeIntervalSince1970: milliseconds / 1000)
    }
}

// Chrome owns the lifetime of this process. Only framed JSON goes to stdout.
final class Bridge: ObservableObject {
    @Published var snapshot: Snapshot?

    init() {
        send("ready")
        DispatchQueue.global(qos: .userInitiated).async {
            while let header = Self.read(4) {
                let count = Int(header.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
                guard (1...65536).contains(count), let bytes = Self.read(count),
                      let snapshot = try? JSONDecoder().decode(Snapshot.self, from: bytes) else { break }
                DispatchQueue.main.async {
                    self.snapshot = snapshot
                    self.send("synced")
                }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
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

    func send(_ type: String) {
        guard let bytes = try? JSONEncoder().encode(["type": type]) else { return }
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
                Text("Chrome").foregroundStyle(.secondary).font(.caption)
            }
            if let s = bridge.snapshot {
                let protected = s.until > Date().timeIntervalSince1970 * 1000
                Label(protected ? "Feeds off until " + Self.time(s.until) : "Feeds available",
                      systemImage: protected ? "lock.fill" : "lock.open")
                    .font(.callout.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10).background(.green.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                Text(s.title.isEmpty ? "Your queue is clear" : s.title)
                    .font(.title3.weight(.semibold)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                if !s.note.isEmpty {
                    Text(s.note).foregroundStyle(.secondary).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                }
                if let session = s.session {
                    if session.pausedAt != nil {
                        Text("On a break").foregroundStyle(.secondary)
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
                    Text("Starting blocks feeds until " + Self.time(s.proposedEnd) + ". No early unlock.")
                        .font(.caption).foregroundStyle(.secondary)
                    Button { bridge.send("start") } label: {
                        Text("Start 10 minutes").frame(maxWidth: .infinity)
                    }.buttonStyle(.borderedProminent).controlSize(.large)
                }
            } else {
                ProgressView("Connecting to Chrome…")
            }
            Divider()
            HStack {
                Button("Open Focus") { bridge.send("dashboard") }
                Spacer()
                Button("Hide menu") { bridge.send("hide") }.buttonStyle(.plain).foregroundStyle(.secondary)
            }
        }.padding(18).frame(width: 310).tint(Color(red: 0.08, green: 0.39, blue: 0.29))
    }
    private static func time(_ ms: Double) -> String {
        Snapshot.date(ms).formatted(date: .omitted, time: .shortened)
    }
}
