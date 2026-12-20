import SwiftUI

enum Setup {
    static let host = "com.prakharktyr.focus"
    static let origin = "chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/"
    static let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    static let folder = support.appending(path: host + "/Extension")
    static let registration = support
        .appending(path: "Google/Chrome/NativeMessagingHosts/" + host + ".json")

    static func install(bundle: Bundle = .main, folder: URL = folder, registration: URL = registration) throws {
        let files = FileManager.default
        let bundled = bundle.resourceURL!.appending(path: "extension")
        let executable = bundle.executableURL!
        let config: [String: Any] = [
            "name": host, "description": "Focus menu bar companion",
            "type": "stdio", "path": executable.path, "allowed_origins": [origin]
        ]
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        let kinds = ["html", "css", "js", "json", "png"]
        let items = try files.contentsOfDirectory(at: bundled, includingPropertiesForKeys: nil)
            .filter { kinds.contains($0.pathExtension) }
        for item in items {
            try Data(contentsOf: item).write(to: folder.appending(path: item.lastPathComponent), options: .atomic)
        }
        // Remove extension files an earlier version had and this one dropped.
        let names = Set(items.map(\.lastPathComponent))
        guard names.contains("manifest.json") else { throw CocoaError(.fileReadCorruptFile) }
        for old in try files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        where kinds.contains(old.pathExtension) && !names.contains(old.lastPathComponent) {
            try files.removeItem(at: old)
        }
        try files.createDirectory(at: registration.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: config, options: .prettyPrinted)
            .write(to: registration, options: .atomic)
    }
}

struct SetupApp: App {
    var body: some Scene {
        Window("Set up Focus", id: "setup") { SetupView() }
            .windowResizability(.contentSize)
    }
}

struct SetupView: View {
    @State private var installed = false
    @State private var copied = false
    @State private var failure: String?
    // Quits the setup app, or closes the window the menu bar companion opened.
    private let close: () -> Void

    init(close: @escaping () -> Void = { NSApp.terminate(nil) }) {
        self.close = close
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 14) {
                Image(nsImage: NSApplication.shared.applicationIconImage).resizable().frame(width: 64, height: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Focus for Mac").font(.title.bold())
                    Text("Block selected websites and Mac apps.").foregroundStyle(.secondary)
                }
            }
            Divider()
            step(1, "Prepare the Chrome extension",
                 "Copy Focus to Application Support and register this app as Chrome’s menu bar companion. Keep the app in place.")
            Button(installed ? "Files ready" : "Prepare extension") {
                do {
                    try Setup.install()
                    installed = true
                    failure = nil
                    NSWorkspace.shared.activateFileViewerSelecting([Setup.folder])
                } catch { failure = error.localizedDescription }
            }
            .buttonStyle(.borderedProminent).disabled(installed).padding(.leading, 36)
            if let failure { Text(failure).foregroundStyle(.red) }
            step(2, "Load Focus in Chrome",
                 "Go to chrome://extensions and enable Developer mode. Click Load unpacked, press ⇧⌘G and paste the folder path. If Focus is already installed, click Reload instead.")
            HStack {
                Button(copied ? "Copied" : "Copy folder path") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(Setup.folder.path, forType: .string)
                    copied = true
                }
                Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([Setup.folder]) }
            }.padding(.leading, 36).disabled(!installed)
            step(3, "Choose your hours",
                 "In Focus, review Ban list. Open Protected hours, select Connect menu bar and choose your hours. App protection continues when Chrome closes.")
            Divider()
            HStack {
                Text("Websites are filtered in enabled Chrome profiles.").font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button("Close") { close() }
            }
        }
        .tint(Color(red: 0.08, green: 0.39, blue: 0.29))
        .padding(28).frame(width: 505)
        .onAppear { NSApp.activate(ignoringOtherApps: true) }
    }

    private func step(_ number: Int, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(String(number)).bold().frame(width: 24, height: 24)
                .background(.green.opacity(0.14), in: Circle())
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.headline)
                Text(detail).foregroundStyle(.secondary).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
