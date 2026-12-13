import Foundation

// Use the installer's actual copy and registration code in the disposable profile.
@main
enum Prepare {
    static func main() throws {
        let app = Bundle(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
        let profile = URL(fileURLWithPath: CommandLine.arguments[2])
        try Setup.install(bundle: app, folder: profile.appending(path: "Extension"),
                          registration: profile.appending(path: "NativeMessagingHosts/" + Setup.host + ".json"))
    }
}
