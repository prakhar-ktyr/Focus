import AppKit

final class GuardLauncher {
    private var previous: AppPolicy?
    private var helper: NSRunningApplication?
    private var launching = false
    private let file = Setup.support.appending(path: Setup.host + "/app-bans.json")
    private let app = Bundle.main.bundleURL.appending(path: "Contents/Helpers/FocusGuard.app")

    func update(_ rules: AppPolicy, completion: @escaping (Bool) -> Void) {
        if rules != previous {
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(rules).write(to: file, options: .atomic)
                previous = rules
            } catch { completion(false); return }
        }
        guard rules.needed else { completion(true); return }
        if let helper, !helper.isTerminated { completion(true); return }
        if launching { return }
        launching = true
        let config = NSWorkspace.OpenConfiguration()
        config.arguments = [file.path]
        config.activates = false
        config.addsToRecentItems = false
        NSWorkspace.shared.openApplication(at: app, configuration: config) { [weak self] instance, error in
            DispatchQueue.main.async {
                self?.launching = false
                self?.helper = instance
                completion(instance != nil && error == nil)
            }
        }
    }
}
