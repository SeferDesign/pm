import SwiftUI
import SeferUI
import SeferBrand

/// How far along a project is: a bar and "7 of 12 done · 58%". Says nothing for a project with no tasks.
struct ProjectProgressView: View {
    var progress: ProjectProgress?

    var body: some View {
        if let text = Timeline.progressText(progress), let progress, let percent = progress.percent {
            VStack(alignment: .leading, spacing: 4) {
                GeometryReader { box in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.hover)
                        Capsule().fill(Theme.success).frame(width: box.size.width * Double(percent) / 100)
                    }
                }
                .frame(height: 6)
                Text("\(text) · \(percent)%").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Progress")
            .accessibilityValue("\(text), \(percent)%")
        }
    }
}

/// Projects on one shared timeline: a line from where each started to its target, with its milestones marked (pm's own and the ones GitHub and
/// Linear report) and today. The marks are listed under each line with their days, so nothing depends on how wide the screen is. A project with
/// no target date or milestones is left off. With `showNames` each line says whose it is (a client's page); alone it is the project's own.
struct ProjectTimelineView: View {
    var projects: [Project]
    var showNames = false
    @Environment(AppRouter.self) private var router

    private let height: CGFloat = 34

    var body: some View {
        let today = Day.today()
        let drawn = projects.filter(Timeline.hasTimeline)
        if !drawn.isEmpty {
            let span = Timeline.span(drawn, today: today)
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(Day.short(span.start)).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    Spacer()
                    Text(Day.short(span.end)).font(Theme.tiny).foregroundStyle(Theme.secondary)
                }
                .accessibilityHidden(true)
                ForEach(drawn) { project in
                    VStack(alignment: .leading, spacing: 6) {
                        if showNames {
                            Button { router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) } label: {
                                Text(project.name).font(Theme.body.weight(.medium)).foregroundStyle(Theme.primary)
                            }
                            .buttonStyle(.plain)
                        }
                        let facts = [Timeline.summary(project, today: today), Timeline.sourceText(project), showNames ? Timeline.progressText(project.progress) : nil].compactMap { $0 }
                        if !facts.isEmpty { Text(facts.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary) }
                        line(Timeline.line(project, span: span, today: today), today: today)
                        marks(Timeline.line(project, span: span, today: today).marks)
                    }
                }
                HStack(spacing: 12) {
                    Label { Text("target date") } icon: { Lucide("flag", size: 10) }
                    Label { Text("milestone") } icon: { diamond(size: 7) }
                    Label { Text("today") } icon: { Rectangle().fill(Theme.accent).frame(width: 1.5, height: 10) }
                }
                .font(Theme.tiny).foregroundStyle(Theme.secondary).accessibilityHidden(true)
            }
        }
    }

    private func diamond(size: CGFloat) -> some View {
        Rectangle().strokeBorder(Theme.primary, lineWidth: 1.5).background(Theme.canvas).frame(width: size, height: size).rotationEffect(.degrees(45))
    }

    private func line(_ line: Timeline.Line, today: String) -> some View {
        GeometryReader { box in
            let width = box.size.width
            let middle = height / 2 + 4
            ZStack(alignment: .topLeading) {
                Capsule().fill(Theme.divider).frame(width: max((line.to - line.from) * width, 2), height: 2).offset(x: line.from * width, y: middle - 1)
                Capsule().fill(Theme.accent.opacity(0.7)).frame(width: max((line.to - line.from) * width * Double(line.passed) / 100, 0), height: 2).offset(x: line.from * width, y: middle - 1)
                Rectangle().fill(Theme.accent).frame(width: 1, height: height).offset(x: line.now * width)
                Text("Today").font(Theme.tiny).foregroundStyle(Theme.accent).padding(.horizontal, 3).background(Theme.canvas)
                    .position(x: min(max(line.now * width, 18), width - 18), y: 5)
                ForEach(line.marks) { mark in
                    Group {
                        if mark.kind == .target { Lucide("flag", size: 14).foregroundStyle(Theme.accent) } else { diamond(size: 8) }
                    }
                    .position(x: mark.position * width, y: middle)
                }
            }
        }
        .frame(height: height + 4)
        .accessibilityHidden(true)
    }

    private func marks(_ marks: [Timeline.Mark]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(marks) { mark in
                HStack(spacing: 6) {
                    if mark.kind == .target { Lucide("flag", size: 11).foregroundStyle(Theme.accent) } else { diamond(size: 6).frame(width: 11, height: 11) }
                    Text(mark.name).foregroundStyle(mark.kind == .target ? Theme.primary : Theme.secondary).fontWeight(mark.kind == .target ? .medium : .regular)
                    Text("· \(Day.label(mark.day))").foregroundStyle(Theme.secondary)
                    if let source = mark.source, source != "pm" { SourceLogo(source: source, size: 11) }
                }
                .font(Theme.small)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// A project's page: its dates and how far along it is, in one block under the title (nothing when it has neither).
struct ProjectTimelineSection: View {
    var project: Project

    var body: some View {
        if Timeline.hasTimeline(project) || (project.progress?.total ?? 0) > 0 {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Timeline").font(Theme.heading)
                    Spacer()
                    Text([Timeline.summary(project), Timeline.sourceText(project)].compactMap { $0 }.joined(separator: " · ")).font(Theme.small).foregroundStyle(Theme.secondary)
                }
                ProjectTimelineView(projects: [project])
                ProjectProgressView(progress: project.progress)
            }
            .padding(14)
            Hairline()
        }
    }
}

/// A client's page: the timeline all its projects share.
struct ClientTimelineSection: View {
    var projects: [Project]

    var body: some View {
        let drawn = projects.filter { ($0.status ?? "active") != "done" && Timeline.hasTimeline($0) }
        if !drawn.isEmpty {
            GroupHeader(title: "Timeline", icon: "calendar-days")
            ProjectTimelineView(projects: drawn, showNames: true).padding(.horizontal, 14).padding(.bottom, 14)
            Hairline()
        }
    }
}

/// A project's target date as a line among the tasks (Upcoming): tapping it opens the project.
struct ProjectTargetRow: View {
    var project: Project
    @Environment(AppRouter.self) private var router

    var body: some View {
        let late = (project.targetDate ?? "") < Day.today()
        Button { router.open(.project("\(project.clientSlug ?? "")/\(project.slug)")) } label: {
            HStack(alignment: .top, spacing: 10) {
                Lucide("flag", size: 14).foregroundStyle(Color(hex: project.clientColor) ?? Theme.accent).frame(width: 14, height: 14).padding(.top, 2).accessibilityLabel("Target date")
                VStack(alignment: .leading, spacing: 3) {
                    Text(project.name).font(Theme.body).foregroundStyle(Theme.primary)
                    FlowLayout(spacing: 6) {
                        if let client = project.clientName { Text(client).font(Theme.small).foregroundStyle(Theme.secondary) }
                        if let progress = Timeline.progressText(project.progress) { Text(progress).font(Theme.small).foregroundStyle(Theme.secondary) }
                    }
                }
                Spacer(minLength: 8)
                if let day = project.targetDate { Chip("Target \(Day.short(day))", icon: "flag", tint: late ? Theme.danger : Theme.primary) }
            }
            .padding(.horizontal, 14).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.hover)
    }
}
