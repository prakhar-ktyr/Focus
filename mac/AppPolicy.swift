import Foundation

/// The standalone helper only needs these fields. No study notes, URLs or browser history.
struct AppPolicy: Codable, Equatable {
    /// Focus 0.4 and earlier sent one set of hours for weekdays and one for weekends.
    struct Hours: Codable, Equatable {
        let enabled: Bool
        let start: String
        let end: String
    }
    struct Schedule: Codable, Equatable {
        let weekdays: Hours
        let weekends: Hours
    }
    /// A scheduled block of the coming weeks, in milliseconds since 1970. Sent from Focus 0.5.
    struct Window: Codable, Equatable {
        let start: Double
        let end: Double
    }
    /// Apps that the running task opens until its timer ends, such as YouTube as a web app.
    struct Opening: Codable, Equatable {
        let apps: [String]
        let until: Double
    }
    let apps: [String]
    let until: Double
    let schedule: Schedule?
    let windows: [Window]?
    let owner: Int32
    /// The Chrome profile whose companion wrote these rules. Focus.app serves one at a time.
    var profile: String? = nil
    var opened: Opening? = nil

    /// A window that ends here never ends: its blocks run back to back. The latest JavaScript date.
    static let noEnd = 8.64e15

    func end(at date: Date, calendar: Calendar = .current) -> Date? {
        var end = Date(timeIntervalSince1970: until / 1000)
        let now = date.timeIntervalSince1970 * 1000
        for window in windows ?? [] where window.start <= now && now < window.end {
            end = max(end, Date(timeIntervalSince1970: window.end / 1000))
        }
        if let schedule {
            let weekday = calendar.component(.weekday, from: date)
            let hours = weekday == 7 || weekday == 1 ? schedule.weekends : schedule.weekdays
            func local(_ value: String) -> Date? {
                let parts = value.split(separator: ":").compactMap { Int($0) }
                guard parts.count == 2 else { return nil }
                return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: date)
            }
            if hours.enabled, let start = local(hours.start), let stop = local(hours.end),
               start <= date && date < stop {
                end = max(end, stop)
            }
        }
        return end > date ? end : nil
    }

    var needed: Bool {
        let now = Date().timeIntervalSince1970 * 1000
        return !apps.isEmpty && (until > now || schedule?.weekdays.enabled == true ||
                                 schedule?.weekends.enabled == true || (windows ?? []).contains { $0.end > now })
    }

    /// The helper's menu line: until when apps are blocked, or when the next block starts.
    func status(at date: Date, calendar: Calendar = .current) -> String {
        if let end = end(at: date, calendar: calendar) {
            return end.timeIntervalSince1970 * 1000 >= Self.noEnd
                ? "Apps blocked while your blocks stay on"
                : "Apps blocked until " + Self.until(end, now: date, calendar: calendar)
        }
        let now = date.timeIntervalSince1970 * 1000
        guard let next = (windows ?? []).map(\.start).filter({ $0 > now }).min() else { return "Scheduled app protection" }
        return "Next block starts " + Self.starts(Date(timeIntervalSince1970: next / 1000), now: date, calendar: calendar)
    }

    /// When something starts: "today at 9:00 PM", "tomorrow at 6:00 AM", "Sat at 9:00 AM" or "Dec 28 at 9:00 AM".
    static func starts(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now),
                                           to: calendar.startOfDay(for: date)).day ?? 0
        let day = days <= 0 ? "today" : days == 1 ? "tomorrow"
            : days < 7 ? date.formatted(.dateTime.weekday(.abbreviated))
            : date.formatted(.dateTime.month(.abbreviated).day())
        return day + " at " + date.formatted(date: .omitted, time: .shortened)
    }

    /// When protection ends, worded as the dashboard words it: "9:30 PM", "9:30 PM tomorrow",
    /// "Sat 9:30 PM", "Dec 28, 9:30 PM", "midnight" or "the end of Sunday".
    static func until(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now),
                                           to: calendar.startOfDay(for: date)).day ?? 0
        let clock = calendar.dateComponents([.hour, .minute], from: date)
        if days >= 1 && clock.hour == 0 && clock.minute == 0 {
            if days == 1 { return "midnight" }
            let last = calendar.date(byAdding: .day, value: -1, to: date) ?? date
            return "the end of " + (days <= 7 ? last.formatted(.dateTime.weekday(.wide))
                                              : last.formatted(.dateTime.month(.abbreviated).day()))
        }
        let time = date.formatted(date: .omitted, time: .shortened)
        if days <= 0 { return time }
        if days == 1 { return time + " tomorrow" }
        if days < 7 { return date.formatted(.dateTime.weekday(.abbreviated)) + " " + time }
        return date.formatted(.dateTime.month(.abbreviated).day()) + ", " + time
    }

    func contains(id: String, name: String, at date: Date = Date()) -> Bool {
        let key = id.lowercased()
        // Keep the study browser, system controls and both Focus processes accessible.
        let protected = ["com.google.chrome", "com.apple.finder", "com.apple.systempreferences",
                         "com.apple.dock", "com.apple.loginwindow", "com.apple.systemuiserver",
                         "com.prakharktyr.focus", "com.prakharktyr.focus.guard"]
        guard !protected.contains(key) else { return false }
        // Installed web apps have per-machine identifiers. Match their names only
        // inside known Safari and Chromium web-app families.
        let web = ["com.apple.safari.webapp.", "com.google.chrome.app.", "com.microsoft.edgemac.app.",
                   "com.brave.browser.app."].contains { key.hasPrefix($0) }
        func listed(_ apps: [String]) -> Bool {
            apps.contains { $0.lowercased() == key || (web && $0 == "web:" + name) }
        }
        if let opened, opened.until > date.timeIntervalSince1970 * 1000, listed(opened.apps) { return false }
        return listed(apps)
    }
}
