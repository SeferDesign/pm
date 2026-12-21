#if !os(macOS)
import SwiftUI
import SeferBrand

/// Settings → About on an iPhone or iPad: the build your Mac is serving over Tailscale (`make send-iphone`, docs/apple.md), and a way
/// to install it. The address comes from the server (the Mac told it) or the push that said a build was ready; it can be changed.
struct UpdateFromMacRows: View {
    private let updates = BuildUpdates.shared
    @State private var editing = false

    var body: some View {
        @Bindable var updates = updates
        LabeledContent("Builds from your Mac") {
            if let origin = updates.origin, !editing {
                // The Mac's install page, in Safari.
                Link(origin.host ?? origin.absoluteString, destination: origin).multilineTextAlignment(.trailing)
            } else {
                TextField("https://my-mac.my-tailnet.ts.net:38443", text: $updates.address)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .multilineTextAlignment(.trailing)
                    .accessibilityLabel("Address your Mac serves builds on")
                    .onSubmit { editing = false; Task { await updates.check() } }
            }
        }
        if updates.tailnetActive {
            Label("Tailscale is on.", icon: "check").font(Theme.small).foregroundStyle(Theme.secondary)
        } else {
            Label("Tailscale is off. Turn it on to reach your Mac.", icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.inProgress)
        }
        if let build = updates.available {
            Label("\(build.version), build \(build.build), is ready on your Mac. You have \(MacBuildAddress.running).", icon: "download")
                .font(Theme.small).foregroundStyle(Theme.inProgress)
            Button("Install", icon: "download") { updates.install() }
        } else if updates.checking {
            Text("Checking your Mac…").font(Theme.small).foregroundStyle(Theme.secondary)
        } else if let problem = updates.problem, updates.tailnetActive {
            Label(problem, icon: "triangle-alert").font(Theme.small).foregroundStyle(Theme.inProgress)
        } else if updates.upToDate {
            Label("This is the newest build your Mac has.", icon: "check").font(Theme.small).foregroundStyle(Theme.secondary)
        }
        if updates.origin != nil {
            Button("Check your Mac", icon: "refresh-cw") { Task { await updates.check() } }.disabled(updates.checking)
            Button(editing ? "Done" : "Change address", icon: editing ? "check" : "pencil") {
                editing.toggle()
                if !editing { Task { await updates.check() } }
            }
        }
        Text("Run make send-iphone on your Mac and pm tells you here, and by notification, when a build is ready. This device needs Tailscale on.")
            .font(Theme.small).foregroundStyle(Theme.secondary)
    }
}
#endif
