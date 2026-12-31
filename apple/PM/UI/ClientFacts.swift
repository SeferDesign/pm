import SwiftUI
import SeferUI
import SeferBrand

/// The client page's figures: the retainer (where Biz can say), the next meeting (where there is one) and when the last update was sent.
struct ClientFacts: View {
    @Environment(AppSession.self) private var session
    var client: Client
    /// False straight under the page's header, which has its own line.
    var topRule = true
    /// Opens the week's summary.
    var draft: () -> Void
    @State private var retainer: Retainer?
    @State private var meeting: ClientNextMeeting.Meeting?
    /// A retainer handed in (a snapshot test draws one the demo data cannot); otherwise it is read from the server.
    private let given: Retainer?

    init(client: Client, topRule: Bool = true, retainer: Retainer? = nil, draft: @escaping () -> Void) {
        self.client = client
        self.topRule = topRule
        self.draft = draft
        given = retainer
        _retainer = State(initialValue: retainer)
    }

    var body: some View {
        Facts(topRule: topRule) {
            if let retainer, retainer.available, let used = retainer.usedMinutes, let total = retainer.retainerMinutes {
                Fact(Self.retainerLabel(retainer), value: "\(Self.hours(used)) of \(Self.hours(total)) hours") {
                    VStack(alignment: .leading, spacing: 8) {
                        ProgressBar(value: Double(used) / Double(max(total, 1)), tint: retainer.over == true ? Theme.danger : Theme.accent,
                                    marker: Double(retainer.elapsedPercent ?? 0) / 100, label: "Retainer used",
                                    valueText: "\(retainer.percent ?? 0) percent of the retainer used, \(retainer.elapsedPercent ?? 0) percent of the \(retainer.periodName) gone")
                        if retainer.over == true || retainer.pace == "ahead" { RetainerPaceChip(retainer: retainer) }
                    }
                    .help("Uninvoiced time in Biz. \(retainer.elapsedPercent ?? 0)% of the \(retainer.periodName) is gone; at this pace it ends at \(Retainer.duration(retainer.projectedMinutes ?? 0)).")
                }
            }
            if let meeting {
                Fact("Next meeting", value: meeting.title) {
                    HStack(spacing: 10) {
                        Text(meeting.when())
                        if let url = meeting.url.flatMap(URL.init(string:)) {
                            Link("Join", destination: url).buttonStyle(.plain).foregroundStyle(Theme.accent).fontWeight(.semibold)
                        }
                    }
                }
            }
            Fact("Last update sent", value: Self.sent(client.updateSentAt)) {
                Button("Draft this week's", action: draft).buttonStyle(.plain).foregroundStyle(Theme.accent).fontWeight(.semibold)
            }
        }
        .task(id: "\(client.slug) \(session.revision) \(client.retainerHours ?? 0) \(client.retainerPeriod ?? "")") {
            let ref = APIClient.segment(client.slug)
            async let next: ClientNextMeeting? = try? await session.get("/clients/\(ref)/next")
            async let figures: Retainer? = given != nil ? given : client.retainerHours == nil ? nil : try? await session.get("/clients/\(ref)/retainer")
            (meeting, retainer) = (await next?.nextMeeting, await figures)
        }
    }

    /// "Retainer in December", "Retainer this week".
    nonisolated static func retainerLabel(_ retainer: Retainer, now: Date = Date()) -> String {
        retainer.periodName == "month" ? "Retainer in \(now.formatted(.dateTime.month(.wide)))" : "Retainer this \(retainer.periodName)"
    }

    /// Minutes as hours: "8.5", "10".
    nonisolated static func hours(_ minutes: Int) -> String {
        (Double(minutes) / 60).formatted(.number.precision(.fractionLength(0...1)))
    }

    nonisolated static func sent(_ moment: String?) -> String {
        moment.flatMap(ISO8601DateFormatter.moment).map { Day.short(Day.string($0)) } ?? "Never"
    }
}

extension AppSession {
    /// Notes that the client's weekly summary was copied to be sent.
    func markUpdateSent(_ slug: String) async {
        do {
            let _: Client = try await client().send("POST", "/clients/\(APIClient.segment(slug))/update-sent")
            didChangeData()
        } catch {
            show(.failure, error.localizedDescription)
        }
    }
}
