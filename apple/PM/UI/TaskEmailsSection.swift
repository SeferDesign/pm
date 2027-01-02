import SwiftUI
import SeferBrand

/// The Gmail conversations connected to a task (SDC-255). pm keeps the subject and the sender, never the text: each opens at Gmail, or in the mail app chosen for its account.
struct TaskEmailsSection: View {
    @Environment(\.openURL) private var openURL
    var emails: [TaskEmail]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Emails").font(Theme.heading)
                Text("\(emails.count)").font(Theme.small).foregroundStyle(Theme.secondary)
            }
            VStack(spacing: 0) {
                ForEach(emails) { email in
                    Button { if let url = email.link { openURL(url) } } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Lucide("mail", size: 14).foregroundStyle(Theme.secondary)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(email.title).font(Theme.body).foregroundStyle(Theme.primary).multilineTextAlignment(.leading)
                                if let at = email.repliedAt.flatMap(ISO8601DateFormatter.moment) {
                                    Text("\(email.replyFrom ?? "Someone") replied \(at.formatted(.relative(presentation: .named, unitsStyle: .wide)))").font(Theme.small).foregroundStyle(Theme.accent)
                                } else if let sender = email.sender { Text(sender).font(Theme.small).foregroundStyle(Theme.tertiary) }
                            }
                            Spacer(minLength: 8)
                        }
                        .padding(.vertical, 6).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Email: \(email.title)").accessibilityHint("Opens it in \(email.opensAt)")
                }
            }
        }
    }
}
