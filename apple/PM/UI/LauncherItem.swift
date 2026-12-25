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
        case newTask, startNext, planDay, replanDay, planWeek, reviewDay, lockDay, planTomorrow, sync, openApp, openSettings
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
        /// New task with this title.
        case newTaskTitled(String)
        /// What ⌘K lists for a task.
        case finish(PMTask), snoozeFor(PMTask), dueFor(PMTask), setDue(PMTask, String?), pickDue(PMTask), focus(PMTask), copyURL(PMTask)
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

    var body: some View {
        HStack(spacing: 10) {
            if let state = item.state {
                StatusIcon(state: state).frame(width: 22)
            } else {
                Lucide(item.icon, size: 14 * Theme.scale).foregroundStyle(item.tint).frame(width: 22)
            }
            #if os(macOS)
            Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
            if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            Spacer(minLength: 8)
            if let trailing = item.trailing { Text(trailing).font(Theme.small).foregroundStyle(item.trailingTint ?? Theme.tertiary).lineLimit(1).fixedSize() }
            if let number { Text("⌘\(number)").font(Theme.tiny.weight(.medium)).foregroundStyle(Theme.secondary).padding(.horizontal, 5).padding(.vertical, 1).background(Theme.hover, in: RoundedRectangle(cornerRadius: 4, style: .continuous)).fixedSize() }
            #else
            // A phone has no room for both on one line: the title, then what it is; the date at the right.
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
                if let subtitle = item.subtitle, !subtitle.isEmpty { Text(subtitle).font(Theme.small).foregroundStyle(Theme.secondary).lineLimit(1) }
            }
            Spacer(minLength: 6)
            if item.state != nil, let trailing = item.trailing { Text(trailing).font(Theme.small).foregroundStyle(item.trailingTint ?? Theme.tertiary).lineLimit(1).fixedSize() }
            #endif
        }
        .padding(.horizontal, 10).frame(minHeight: Theme.scale > 1 ? 46 : 34)
        .background(selected ? Theme.selected : .clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
        .overlay { if outlined { RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.accent.opacity(0.7), lineWidth: 1) } }
        .padding(.horizontal, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
