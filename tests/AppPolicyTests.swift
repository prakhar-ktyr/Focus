import Foundation

@main
enum PolicyTests {
    static func main() {
        let hours = AppPolicy.Hours(enabled: true, start: "06:00", end: "16:00")
        let off = AppPolicy.Hours(enabled: false, start: "08:00", end: "09:00")
        let rules = AppPolicy(apps: ["com.apple.Safari", "web:YouTube", "com.google.Chrome"],
                              until: 0, schedule: .init(weekdays: off, weekends: hours), owner: 0)
        let calendar = Calendar(identifier: .gregorian)
        func date(_ day: Int, _ hour: Int) -> Date {
            calendar.date(from: .init(year: 2026, month: 12, day: day, hour: hour))!
        }
        precondition(rules.end(at: date(19, 6), calendar: calendar) == date(19, 16))
        precondition(rules.end(at: date(19, 16), calendar: calendar) == nil)
        precondition(rules.end(at: date(21, 7), calendar: calendar) == nil)
        precondition(rules.contains(id: "com.apple.Safari", name: "Safari"))
        precondition(rules.contains(id: "com.microsoft.edgemac.app.example", name: "YouTube"))
        precondition(!rules.contains(id: "com.apple.Safari.WebApp.example", name: "Calendar"))
        precondition(!rules.contains(id: "com.google.Chrome", name: "Chrome"))
        precondition(!rules.contains(id: "org.test.reader", name: "YouTube"))
        print("Native schedule boundaries, browser IDs and web app matching passed.")
    }
}
