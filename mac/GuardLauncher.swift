import AppKit

/// Writes the app rules for FocusGuard and keeps the helper of this build running while they need it.
final class GuardLauncher {
    enum Outcome { case ready, failed, otherProfile }
    /// Reports a helper that stopped and was started again, or could not be, outside `update`.
    var changed: ((Outcome) -> Void)?
    private var rules: AppPolicy?
    private var written: AppPolicy?
    private var helper: NSRunningApplication?
    private var launching = false
    private var waiting: [(Outcome) -> Void] = []
    private var restarts: [Date] = []
    // macOS posts no quit notification for menu bar apps like the helper, so watch it directly.
    private var watch: NSKeyValueObservation?
    private let file = Setup.support.appending(path: Setup.host + "/app-bans.json")
    private let app = Bundle.main.bundleURL.appending(path: "Contents/Helpers/FocusGuard.app")

    func update(_ next: AppPolicy, completion: @escaping (Outcome) -> Void) {
        if heldByOtherProfile(than: next) { completion(.otherProfile); return }
        if next != written {
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(next).write(to: file, options: .atomic)
                written = next
            } catch { completion(.failed); return }
        }
        rules = next
        guard next.needed else { completion(.ready); return }
        if let helper, !helper.isTerminated { completion(.ready); return }
        start(then: completion)
    }

    /// Focus.app protects apps for one Chrome profile at a time. Another profile's
    /// companion that is still running keeps its rules while they protect anything.
    private func heldByOtherProfile(than next: AppPolicy) -> Bool {
        guard let data = try? Data(contentsOf: file),
              let saved = try? JSONDecoder().decode(AppPolicy.self, from: data),
              saved.owner != next.owner, let theirs = saved.profile, theirs != next.profile, saved.needed,
              let owner = NSRunningApplication(processIdentifier: saved.owner), !owner.isTerminated,
              owner.bundleIdentifier == Bundle.main.bundleIdentifier else { return false }
        return true
    }

    private func start(then completion: @escaping (Outcome) -> Void) {
        waiting.append(completion)
        guard !launching else { return }
        launching = true
        retireStale { self.launch() }
    }

    /// The helper quit or crashed. Start it again while the rules need it, but not in a loop.
    private func lost() {
        helper = nil
        watch = nil
        guard let rules, rules.needed else { return }
        let now = Date()
        restarts = restarts.filter { now.timeIntervalSince($0) < 60 } + [now]
        guard restarts.count <= 3 else { changed?(.failed); return }
        start { [weak self] outcome in self?.changed?(outcome) }
    }

    /// LaunchServices hands back a helper that is already running, even one from an
    /// earlier build or another copy of Focus.app. Quit it so this build's helper runs.
    private func retireStale(then next: @escaping () -> Void) {
        let executable = app.appending(path: "Contents/MacOS/FocusGuard")
        guard let id = Bundle(url: app)?.bundleIdentifier,
              let built = (try? executable.resourceValues(forKeys: [.contentModificationDateKey]))?
                .contentModificationDate else { next(); return }
        let path = app.resolvingSymlinksInPath().path
        let stale = NSRunningApplication.runningApplications(withBundleIdentifier: id).filter {
            $0.bundleURL?.resolvingSymlinksInPath().path != path || ($0.launchDate ?? .distantFuture) < built
        }
        guard !stale.isEmpty else { next(); return }
        // The helper keeps no state, so it can stop at once.
        stale.forEach { $0.forceTerminate() }
        var checks = 0
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { timer in
            checks += 1
            guard stale.allSatisfy(\.isTerminated) || checks >= 30 else { return }
            timer.invalidate()
            next()
        }
    }

    private func launch() {
        let config = NSWorkspace.OpenConfiguration()
        config.arguments = [file.path]
        config.activates = false
        config.addsToRecentItems = false
        NSWorkspace.shared.openApplication(at: app, configuration: config) { [weak self] instance, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.launching = false
                self.helper = instance
                self.watch = instance?.observe(\.isTerminated) { [weak self] gone, _ in
                    DispatchQueue.main.async {
                        guard let self, gone.isTerminated, self.helper === gone else { return }
                        self.lost()
                    }
                }
                let callbacks = self.waiting
                self.waiting = []
                callbacks.forEach { $0(instance != nil && error == nil ? .ready : .failed) }
                // A helper that quit before it was watched sends no change.
                if instance?.isTerminated == true { self.lost() }
            }
        }
    }
}
