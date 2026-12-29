import SwiftUI

/// Groups of tasks under headers, each row opening the task beside the list.
struct TaskSection: Identifiable {
    var title: String
    var tasks: [PMTask]
    var icon: String?
    /// The day the section is, so a row does not repeat it.
    var day: String?
    /// How many tasks are listed before "Show more".
    var limit: Int?
    /// Calendar events under the same header (Upcoming), listed before the tasks.
    var events: [EventEntry] = []
    /// Projects whose target date falls under the same header (Upcoming), listed before the events.
    var targets: [Project] = []
    /// A day's events and tasks as one list (Today), in this order; with it, `tasks` and `events` are not listed again. Late and
    /// important tasks are marked, and a task planned for a time shows it.
    var entries: [AgendaEntry]?
    /// No header over the list (Today's own day: the day is already named above the page).
    var headerless = false
    /// Starts folded, until it is opened (Today's Tomorrow).
    var foldedAtStart = false
    /// What the header offers besides folding.
    var header: Header?
    /// Listed even with nothing in it, so there is a day to drop a task on.
    var keepsEmpty = false

    enum Header: Hashable {
        /// Overdue: move them all.
        case moveOverdue
        /// The client page's: a name over a line.
        case ruled
        /// A project's name over a line, which opens it, with New task for it.
        case project(ref: String, id: Int, client: String)
        /// A new task due on this day.
        case add(day: String)
        /// A client's group: a new task for it, or its page.
        case client(String)
    }
    var id: String { title }
    var count: Int { entries?.count ?? tasks.count + events.count + targets.count }
    /// Every task of the section, however it is listed (select mode ticks them).
    var allTasks: [PMTask] {
        let listed = entries?.compactMap { entry -> PMTask? in if case .task(let task, _) = entry { return task } else { return nil } } ?? []
        return listed + tasks
    }
    /// Birthdays are a small strip above the section's rows (see `BirthdayStrip`), not rows among them.
    var birthdays: [EventEntry] { (entries?.compactMap(\.birthday) ?? []) + events.filter(\.event.isBirthday) }
}
