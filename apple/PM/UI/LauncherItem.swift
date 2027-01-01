import SwiftUI
import SeferUI
import SeferBrand

/// One line in the launcher.
struct LauncherItem: Identifiable, Hashable {
    enum Kind: Hashable {
        case task(PMTask)
        case command(Command)
        case project(Project)
        case client(Client)
        case planBlock(PlanBlock)
        /// A meeting on today's calendar.
        case event(CalendarEvent)
    }

    enum Command: Hashable {
        case newTask, timeline, startNext, planDay, replanDay, planWeek, reviewDay, lockDay, planTomorrow, sync, openApp, openSettings
        /// The Tasks page, showing what is waiting on someone else.
        case waitingOnOthers
        case goTo(Route)
        /// A meeting's follow-through (its action items, a recap): the note given, else the Notes page.
        case followUp(Int?)
        /// Hand Off or Pause a Client: on the client given, else one to choose (a paused client opens on Resume).
        case handOff(String?)
        /// Decision mode (SDC-241): Needs Me one item at a time, in a sheet.
        case decide
        /// Push the lowest-ranked work off an overbooked day or week to the next day with room.
        case relieve(CapacityWarning)
        /// Mac only: records the call you are on.
        case recordMeeting
        /// Updates from pm's repository through pm agent when one is set in Settings, else opens the newest release on GitHub; when this build is behind it. `checkForUpdate` asks the server for a newer release now.
        case updateApp, checkForUpdate
        /// A pull request you were asked to review, at GitHub.
        case openLink(String)
        /// iPhone and iPad: installs the newer build your Mac is serving over Tailscale (`make send-iphone`).
        case installBuild
        /// Starts "Snooze which task?": the launcher lists tasks to choose from, then Tomorrow and Next week.
        case snoozePick
        /// Sets the task aside until a day (nil wakes it), pm only.
        case snoozeUntil(PMTask, SnoozeChoice?)
        /// The Tasks page, on a saved view's filters and sort.
        case openView(SavedTaskView)
        /// Wrap Up for a task whose pull request merged (its outcome, a line for the client).
        case wrapUp(PMTask)
        /// A recently opened task.
        case openTask(Int)
        /// A chat with AI: the one given or a new one, sending `saying` at once (the Mac only).
        case chat(String?, saying: String?)
        /// A new chat with this task attached.
        case chatAbout(PMTask)
        /// New task with this title.
        case newTaskTitled(String)
        /// What ⌘K lists for a task.
        case aiReview(PMTask)
        case finish(PMTask), tonight(PMTask), snoozeFor(PMTask), dueFor(PMTask), setDue(PMTask, String?), pickDue(PMTask), focus(PMTask), copyURL(PMTask)
    }

    var id: String, section: String
    var title: String, subtitle: String?
    /// Shown at the right of the line, dimmed: a shortcut.
    var trailing: String?
    var icon: String
    var tint: Color = Theme.secondary
    /// A task's state ("open", "active", "done", "dropped"): drawn with the same status icon as the task lists, instead of `icon`.
    var state: String?
    /// Tints `trailing` (a due date that is overdue is red).
    var trailingTint: Color?
    var kind: Kind
    /// Other words that find a command ("calendar" finds "Plan my day"), matched when you type but not shown.
    var keywords = ""
}

struct LauncherRow: View {
    var item: LauncherItem
    var selected: Bool
    /// ⇥ is on this line (as opposed to it being the one ↩ would choose from the field).
    var outlined = false
    /// The ⌘ number that runs this line, shown while ⌘ is held (Mac).
    var number: Int?
    /// What ↩ does, said on the chosen line (Mac).
    var verb: String?

    var body: some View {
        #if os(macOS)
        let trailing = item.trailing
        #else
        // A phone shows only a task's date at the end.
        let trailing = item.state == nil ? nil : item.trailing
        #endif
        PaletteRow(item.title, subtitle: item.subtitle, trailing: trailing, trailingTint: item.trailingTint, verb: verb, number: number, selected: selected, outlined: outlined) {
            if let state = item.state {
                StatusIcon(state: state)
            } else {
                #if os(macOS)
                // Quiet on the Mac: the words say what a line is.
                Lucide(item.icon, size: 14).foregroundStyle(Theme.tertiary)
                #else
                Lucide(item.icon, size: 14 * Theme.scale).foregroundStyle(item.tint)
                #endif
            }
        }
    }
}
