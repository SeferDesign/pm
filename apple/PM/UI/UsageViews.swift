import SwiftUI
import SeferUI
import SeferBrand

/// What agents used and cost (an estimate: tokens at list prices), for the account by day, week or month, with Claude's limits where
/// they can be read.
struct UsageScreen: View {
    @Environment(AppSession.self) private var session
    @State private var by = "day"
    /// What was last read, which stays on screen while another grouping loads.
    @State private var summary: UsageSummary?
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Usage") {
                if summary.map({ !$0.series.isEmpty }) == true {
                    Picker("Group by", selection: $by) {
                        Text("Day").tag("day")
                        Text("Week").tag("week")
                        Text("Month").tag("month")
                    }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
                }
            }
            HeaderRule()
            if let summary {
                ScrollView { UsageContent(summary: summary) }.scrollColumn(inset: 24)
            } else if let failure {
                EmptyNote(text: failure)
                Spacer(minLength: 0)
            } else {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(by)|\(session.revision)") {
            do {
                summary = try await session.get("/usage", query: ["by": by]) as UsageSummary
                failure = nil
            } catch {
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }
}

/// The page's body (drawn on its own by the snapshot test, which does not draw scroll views).
struct UsageContent: View {
    var summary: UsageSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let reading = summary.reading, reading.available { ReadingView(reading: reading) }
            if let limits = summary.limits, limits.claude.available { LimitsView(limits: limits) }
            if summary.totals.totalTokens > 0 {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(summary.totals.costText).font(BrandFont.sized(26, .title, weight: .semibold)).monospacedDigit()
                        Text("\(Day.short(summary.from)) – \(Day.short(summary.to)), \(summary.totals.tokensText) tokens").font(Theme.small).foregroundStyle(Theme.secondary)
                            .help("\(Usage.tokens(summary.totals.inputTokens)) in, \(Usage.tokens(summary.totals.outputTokens)) out, \(Usage.tokens(summary.totals.cachedTokens)) cached")
                    }
                    .help("Estimated: tokens at each model's list price")
                    if summary.totals.unpricedTokens > 0 {
                        Text("\(Usage.tokens(summary.totals.unpricedTokens)) tokens are for models with no price, so the cost leaves them out.").font(Theme.small).foregroundStyle(Theme.secondary)
                    }
                }
            }
            if summary.series.isEmpty {
                Text("No usage yet").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if !summary.series.isEmpty { UsageChart(series: summary.series, by: summary.by) }
            group("By client", summary.byClient) { item in
                if let slug = item.clientSlug {
                    Button { Shared.router.open(.client(slug)) } label: { UsageGroupRow(name: item.clientName ?? slug, totals: item.totals) }.buttonStyle(.plain).contentShape(Rectangle()).hoverFill()
                } else {
                    UsageGroupRow(name: item.clientName ?? "No client", totals: item.totals)
                }
            }
            group("By model", summary.byModel) { UsageGroupRow(name: $0.model ?? "", totals: $0.totals) }
            if !summary.topTasks.isEmpty || summary.notTiedToATask.totalTokens > 0 {
                VStack(alignment: .leading, spacing: 0) {
                    SectionHeading("By task", inset: 0)
                    ForEach(summary.topTasks) { item in
                        if let id = item.taskId {
                            Button { Shared.router.openTask(id) } label: { UsageGroupRow(name: item.title ?? "", totals: item.totals) }.buttonStyle(.plain).contentShape(Rectangle()).hoverFill()
                            Hairline()
                        }
                    }
                    if summary.notTiedToATask.totalTokens > 0 {
                        UsageGroupRow(name: "Not tied to a task", totals: summary.notTiedToATask).help("Work on other branches")
                        Hairline()
                    }
                }
            }
        }
        .padding(20).frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func group(_ title: String, _ items: [UsageGroup], @ViewBuilder row: @escaping (UsageGroup) -> some View) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionHeading(title, inset: 0)
                ForEach(items) { item in
                    row(item)
                    Hairline()
                }
            }
        }
    }
}

/// The cost of each day, week or month as a bar, oldest first: the one under the pointer (or tapped) says its figures above.
struct UsageChart: View {
    var series: [UsageGroup]
    var by: String
    @State private var chosen: String?

    private var most: Double { max(series.map(\.totals.costUsd).max() ?? 0, 0.01) }
    private func figures(_ item: UsageGroup) -> String { "\(Self.label(item.period ?? "")): \(item.totals.costText), \(item.totals.tokensText) tokens" }
    private static func label(_ period: String) -> String { period.count == 10 ? Day.short(period) : period }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(series.first { $0.period == chosen }.map(figures) ?? "By \(by)").font(Theme.heading).monospacedDigit()
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(series) { item in
                    Rectangle()
                        .fill(Theme.accent.opacity(chosen == nil || chosen == item.period ? 1 : 0.45))
                        .frame(maxWidth: .infinity).frame(height: max(2, 96 * item.totals.costUsd / most))
                        // The whole column answers, not only the bar.
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom).contentShape(Rectangle())
                        .onHover { inside in if inside { chosen = item.period } else if chosen == item.period { chosen = nil } }
                        .onTapGesture { chosen = item.period }
                        .help(figures(item))
                        .accessibilityElement().accessibilityLabel(figures(item))
                }
            }
            .frame(height: 96)
            if let first = series.first?.period, let last = series.last?.period, first != last {
                HStack { Text(Self.label(first)); Spacer(); Text(Self.label(last)) }.font(Theme.tiny).foregroundStyle(Theme.tertiary)
            }
        }
    }
}

struct UsageGroupRow: View {
    var name: String
    var totals: UsageTotals

    var body: some View {
        HStack(spacing: 8) {
            Text(name).font(Theme.body).lineLimit(1)
            Spacer(minLength: 8)
            Text(totals.tokensText).font(Theme.small).foregroundStyle(Theme.secondary).monospacedDigit()
            Text(totals.costText).font(Theme.body).monospacedDigit().frame(minWidth: 64, alignment: .trailing)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

/// How the last read of the logs went: a warning for anything that makes the numbers too low or too old, then when it was and what it found.
struct ReadingView: View {
    var reading: UsageReading

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(reading.warnings, id: \.self) { warning in
                Label(warning, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.inProgress)
            }
            Text("Read \(reading.ageMinutes ?? 0) min ago: \(reading.files ?? 0) log files, \(reading.messages ?? 0) messages.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
        }
    }
}

/// Claude's five-hour and weekly windows from the last reading (with how old it is), or why there is no reading.
struct LimitsView: View {
    var limits: UsageLimits

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if limits.claude.available {
                meter("5-hour window", limits.claude.fiveHour)
                meter("Weekly window", limits.claude.sevenDay)
                Text("Claude limits, read \(limits.claude.ageMinutes ?? 0) min ago" + (limits.claude.source.map { " from \($0)" } ?? "") + ". They update when Claude runs in T3 Code.")
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            } else {
                Text(limits.claude.reason ?? "Limit not available").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: Theme.radiusMedium))
    }

    @ViewBuilder private func meter(_ name: String, _ window: LimitWindow?) -> some View {
        if let window {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(name).font(Theme.body)
                    Spacer()
                    Text(window.percent.map { "\($0)%" } ?? "reset since the last reading").font(Theme.body).monospacedDigit()
                    if window.percent != nil, let label = window.paceLabel {
                        Chip(label, icon: window.over == true ? "triangle-alert" : window.pace == "ahead" ? "gauge" : "circle-check", tint: window.over == true ? Theme.danger : window.pace == "ahead" ? Theme.inProgress : Theme.secondary)
                    }
                }
                if let percent = window.percent {
                    let tint = percent >= 90 ? Theme.danger : percent >= 70 ? Theme.inProgress : Theme.accent
                    ProgressBar(value: Double(percent) / 100, tint: tint, height: 8, marker: window.elapsedPercent.map { Double($0) / 100 }, markerLabel: "Pace", label: name,
                                valueText: "\(percent) percent used" + (window.elapsedPercent.map { ", \($0) percent of the window gone" } ?? ""))
                    if let text = window.paceText { Text(text).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
        }
    }
}

/// What agents used for a client over the last 90 days, and the tasks they used it on.
struct ClientUsageSection: View {
    @Environment(AppSession.self) private var session
    var slug: String
    @State private var usage: ItemUsage?

    var body: some View {
        Group {
            if let usage, usage.totals.totalTokens > 0 {
                VStack(spacing: 0) {
                    GroupHeader(title: "Agent usage", icon: "bot")
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(usage.totals.costText).font(BrandFont.sized(22, .title2, weight: .semibold)).monospacedDigit()
                            Text("estimated, last 90 days, \(usage.totals.tokensText) tokens").font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        ForEach((usage.topTasks ?? []).prefix(5)) { item in
                            if let id = item.taskId {
                                Button { Shared.router.openTask(id) } label: { UsageGroupRow(name: item.title ?? "", totals: item.totals) }.buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                    Hairline()
                }
            }
        }
        .task(id: session.revision) { usage = try? await session.get("/clients/\(APIClient.segment(slug))/usage", query: ["days": "90"]) as ItemUsage }
    }
}
