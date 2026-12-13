import Foundation

/// The standalone helper only needs these fields. No study notes, URLs or browser history.
struct AppPolicy: Codable, Equatable {
    struct Hours: Codable, Equatable {
        let enabled: Bool
        let start: String
        let end: String
    }
    struct Schedule: Codable, Equatable {
        let weekdays: Hours
        let weekends: Hours
    }
    let apps: [String]
    let until: Double
    let schedule: Schedule
    let owner: Int32

    func end(at date: Date, calendar: Calendar = .current) -> Date? {
        var end = Date(timeIntervalSince1970: until / 1000)
        let weekday = calendar.component(.weekday, from: date)
        let hours = weekday == 7 || weekday == 1 ? schedule.weekends : schedule.weekdays
        if hours.enabled {
            func local(_ value: String) -> Date? {
                let parts = value.split(separator: ":").compactMap { Int($0) }
                guard parts.count == 2 else { return nil }
                return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: date)
            }
            if let start = local(hours.start), let stop = local(hours.end), start <= date && date < stop {
                end = max(end, stop)
            }
        }
        return end > date ? end : nil
    }

    var needed: Bool {
        !apps.isEmpty && (until > Date().timeIntervalSince1970 * 1000 ||
                          schedule.weekdays.enabled || schedule.weekends.enabled)
    }

    func contains(id: String, name: String) -> Bool {
        let key = id.lowercased()
        // Keep the study browser, system controls and both Focus processes accessible.
        let protected = ["com.google.chrome", "com.apple.finder", "com.apple.systempreferences",
                         "com.apple.dock", "com.apple.loginwindow", "com.apple.systemuiserver",
                         "com.prakharktyr.focus", "com.prakharktyr.focus.guard"]
        guard !protected.contains(key) else { return false }
        if apps.contains(where: { $0.lowercased() == key }) { return true }
        // Installed web apps have per-machine identifiers. Match their names only
        // inside known Safari and Chromium web-app families.
        let web = ["com.apple.safari.webapp.", "com.google.chrome.app.", "com.microsoft.edgemac.app.",
                   "com.brave.browser.app."].contains { key.hasPrefix($0) }
        return web && apps.contains { $0 == "web:" + name }
    }
}
