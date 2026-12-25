import Foundation

@main
enum PolicyTests {
    static func main() {
        let hours = AppPolicy.Hours(enabled: true, start: "06:00", end: "16:00")
        let off = AppPolicy.Hours(enabled: false, start: "08:00", end: "09:00")
        // Hours from Focus 0.4 and earlier still apply.
        let rules = AppPolicy(apps: ["com.apple.Safari", "web:YouTube", "com.google.Chrome"],
                              until: 0, schedule: .init(weekdays: off, weekends: hours), windows: nil, owner: 0)
        let calendar = Calendar(identifier: .gregorian)
        func date(_ day: Int, _ hour: Int) -> Date {
            calendar.date(from: .init(year: 2026, month: 12, day: day, hour: hour))!
        }
        precondition(rules.end(at: date(19, 6), calendar: calendar) == date(19, 16))
        precondition(rules.end(at: date(19, 16), calendar: calendar) == nil)
        precondition(rules.end(at: date(21, 7), calendar: calendar) == nil)
        // Windows from Focus 0.5: all of Saturday and Sunday, then a Monday evening.
        let ms = { (d: Date) in d.timeIntervalSince1970 * 1000 }
        let planned = AppPolicy(apps: ["com.apple.Safari"], until: 0, schedule: nil,
                                windows: [.init(start: ms(date(19, 0)), end: ms(date(21, 0))),
                                          .init(start: ms(date(21, 20)), end: ms(date(21, 22)))], owner: 0)
        precondition(planned.end(at: date(20, 13), calendar: calendar) == date(21, 0))
        precondition(planned.end(at: date(21, 9), calendar: calendar) == nil)
        precondition(planned.end(at: date(21, 21), calendar: calendar) == date(21, 22))
        precondition(planned.end(at: date(21, 22), calendar: calendar) == nil)
        precondition(planned.needed == (Date() < date(21, 22)))
        let unplanned = AppPolicy(apps: ["com.apple.Safari"], until: 0, schedule: nil, windows: [], owner: 0)
        precondition(!unplanned.needed)
        // The helper's menu names the end, the next block, or no end for blocks that run back to back.
        precondition(planned.status(at: date(20, 13), calendar: calendar).hasPrefix("Apps blocked until "))
        precondition(planned.status(at: date(21, 9), calendar: calendar).hasPrefix("Next block starts "))
        let endless = AppPolicy(apps: ["com.apple.Safari"], until: 0, schedule: nil,
                                windows: [.init(start: ms(date(19, 0)), end: AppPolicy.noEnd)], owner: 0)
        precondition(endless.needed)
        precondition(endless.status(at: date(20, 13), calendar: calendar) == "Apps blocked while your blocks stay on")
        // Rules without a profile, from companions before profiles, still decode.
        let old = #"{"apps":["com.apple.Safari"],"until":0,"windows":[],"owner":7}"#
        precondition((try? JSONDecoder().decode(AppPolicy.self, from: Data(old.utf8)))?.profile == nil)
        // End times name the day when it is not today.
        precondition(AppPolicy.until(date(20, 0), now: date(19, 13), calendar: calendar) == "midnight")
        precondition(AppPolicy.until(date(21, 0), now: date(19, 13), calendar: calendar).hasPrefix("the end of "))
        precondition(AppPolicy.until(date(20, 7), now: date(19, 13), calendar: calendar).hasSuffix(" tomorrow"))
        precondition(rules.contains(id: "com.apple.Safari", name: "Safari"))
        precondition(rules.contains(id: "com.microsoft.edgemac.app.example", name: "YouTube"))
        precondition(!rules.contains(id: "com.apple.Safari.WebApp.example", name: "Calendar"))
        precondition(!rules.contains(id: "com.google.Chrome", name: "Chrome"))
        precondition(!rules.contains(id: "org.test.reader", name: "YouTube"))
        // A task that opens YouTube opens its web app too, until the timer ends. Other apps stay hidden.
        var opened = rules
        opened.opened = .init(apps: ["web:YouTube"], until: ms(date(19, 14)))
        for (hour, hidden) in [(13, false), (14, true)] {
            precondition(opened.contains(id: "com.google.Chrome.app.example", name: "YouTube", at: date(19, hour)) == hidden)
            precondition(opened.contains(id: "com.apple.Safari", name: "Safari", at: date(19, hour)))
        }
        print("Native schedule boundaries, windows, end times, menu lines, browser IDs, web app matching and opened apps passed.")
    }
}
