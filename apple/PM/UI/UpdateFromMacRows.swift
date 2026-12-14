#if !os(macOS)
import SwiftUI

/// Settings → About on an iPhone or iPad: the build your Mac is serving over Tailscale (`make send-iphone`, docs/apple.md), and a way
/// to install it. The address is set here once, or learned from the push that says a build is ready.
struct UpdateFromMacRows: View {
    private let updates = BuildUpdates.shared

    var body: some View {
        @Bindable var updates = updates
        LabeledContent("Builds from your Mac") {
            TextField("https://my-mac.my-tailnet.ts.net:38443", text: $updates.address)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .multilineTextAlignment(.trailing)
                .accessibilityLabel("Address your Mac serves builds on")
                .onSubmit { Task { await updates.check() } }
        }
        if let build = updates.available {
            Label("\(build.version), build \(build.build), is ready on your Mac. You have \(MacBuildAddress.running).", icon: "download")
                .font(Theme.small).foregroundStyle(Theme.inProgress)
            Button("Install", icon: "download") { updates.install() }
        } else if updates.checking {
            Text("Checking your Mac…").font(Theme.small).foregroundStyle(Theme.secondary)
        } else if let problem = updates.problem {
            Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.inProgress)
        } else if updates.upToDate {
            Label("This is the newest build your Mac has.", icon: "check").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        if updates.origin != nil {
            Button("Check your Mac", icon: "refresh-cw") { Task { await updates.check() } }.disabled(updates.checking)
        }
        Text("Run make send-iphone on your Mac and pm tells you here, and by notification, when a build is ready. This iPhone needs Tailscale on.")
            .font(Theme.small).foregroundStyle(Theme.secondary)
    }
}
#endif
