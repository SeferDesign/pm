import SwiftUI

/// What agents used and cost (an estimate: tokens at list prices), for the account by day, week or month, with Claude's limits where
/// they can be read.
struct UsageScreen: View {
    @State private var by = "day"

    var body: some View {
        VStack(spacing: 0) {
            PageTitle(title: "Usage", subtitle: "Estimated cost: tokens at each model's list price") {
                Picker("Group by", selection: $by) {
                    Text("Day").tag("day")
                    Text("Week").tag("week")
                    Text("Month").tag("month")
                }
                .pickerStyle(.segmented).labelsHidden().fixedSize()
            }
            Divider().overlay(Theme.divider)
            Loaded(load: { [by] session in try await session.get("/usage", query: ["by": by]) as UsageSummary }) { summary, _ in
                ScrollView { UsageContent(summary: summary) }
            }
            .id(by)
        }
    }
}

/// The page's body (drawn on its own by the snapshot test, which does not draw scroll views).
struct UsageContent: View {
    var summary: UsageSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let reading = summary.reading, reading.available { ReadingView(reading: reading) }
            if let limits = summary.limits { LimitsView(limits: limits) }
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(summary.totals.costText).font(.system(size: 26, weight: .semibold)).monospacedDigit()
                    Text("estimated cost, \(summary.from) to \(summary.to)").font(Theme.small).foregroundStyle(Theme.secondary)
                }
                Text("\(summary.totals.tokensText) tokens: \(Usage.tokens(summary.totals.inputTokens)) in, \(Usage.tokens(summary.totals.outputTokens)) out, \(Usage.tokens(summary.totals.cachedTokens)) cached." + (summary.totals.unpricedTokens > 0 ? " \(Usage.tokens(summary.totals.unpricedTokens)) tokens are for models with no price, so the cost leaves them out." : ""))
                    .font(Theme.small).foregroundStyle(Theme.secondary)
            }
            if summary.series.isEmpty {
                Text("Nothing has been used in this time, or pm agent has not read the logs yet (it does every few minutes).").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            group("By \(summary.by)", summary.series.reversed()) { UsageGroupRow(name: $0.period ?? "", totals: $0.totals) }
            group("By model", summary.byModel) { UsageGroupRow(name: $0.model ?? "", totals: $0.totals) }
            group("By client", summary.byClient) { UsageGroupRow(name: $0.clientName ?? "No client", totals: $0.totals) }
            group("Busiest tasks", summary.topTasks) { item in
                if let id = item.taskId {
                    Button { Shared.router.openTask(id) } label: { UsageGroupRow(name: item.title ?? "", totals: item.totals) }.buttonStyle(.plain)
                }
            }
            if summary.notTiedToATask.totalTokens > 0 {
                Text("Not tied to a task (work on other branches): \(summary.notTiedToATask.costText), \(summary.notTiedToATask.tokensText) tokens.").font(Theme.small).foregroundStyle(Theme.secondary)
            }
        }
        .padding(20).frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func group(_ title: String, _ items: [UsageGroup], @ViewBuilder row: @escaping (UsageGroup) -> some View) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(Theme.heading).padding(.bottom, 6)
                ForEach(items) { item in
                    row(item)
                    Divider().overlay(Theme.divider)
                }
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
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8))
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
                    Group {
                        if let elapsed = window.elapsedPercent {
                            PaceBar(fill: Double(percent) / 100, elapsedPercent: elapsed, tint: tint, barHeight: 8)
                        } else {
                            ProgressView(value: Double(min(percent, 100)), total: 100).tint(tint)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(name): \(percent) percent used" + (window.elapsedPercent.map { ", \($0) percent of the window gone" } ?? ""))
                    if let text = window.paceText { Text(text).font(Theme.small).foregroundStyle(Theme.secondary) }
                }
            }
        }
    }
}

/// What agents used on a task (everything run on the branch pm started its agent on), under its description. Nothing while there is none.
struct TaskUsageSection: View {
    @Environment(AppSession.self) private var session
    var taskId: Int
    @State private var usage: ItemUsage?

    var body: some View {
        Group {
            if let usage, usage.totals.totalTokens > 0 {
                VStack(alignment: .leading, spacing: 4) {
                    Divider().overlay(Theme.divider)
                    Text("Agent usage").font(Theme.heading)
                    Text("\(usage.totals.costText) estimated cost · \(usage.totals.tokensText) tokens (\(Usage.tokens(usage.totals.inputTokens)) in, \(Usage.tokens(usage.totals.outputTokens)) out, \(Usage.tokens(usage.totals.cachedTokens)) cached)")
                        .font(Theme.small).foregroundStyle(Theme.secondary)
                }
            }
        }
        .task(id: session.revision) { usage = try? await session.get("/tasks/\(taskId)/usage") as ItemUsage }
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
                            Text(usage.totals.costText).font(.system(size: 22, weight: .semibold)).monospacedDigit()
                            Text("estimated cost in the last 90 days · \(usage.totals.tokensText) tokens").font(Theme.small).foregroundStyle(Theme.secondary)
                        }
                        ForEach((usage.topTasks ?? []).prefix(5)) { item in
                            if let id = item.taskId {
                                Button { Shared.router.openTask(id) } label: { UsageGroupRow(name: item.title ?? "", totals: item.totals) }.buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                    Divider().overlay(Theme.divider)
                }
            }
        }
        .task(id: session.revision) { usage = try? await session.get("/clients/\(APIClient.segment(slug))/usage", query: ["days": "90"]) as ItemUsage }
    }
}
