import SwiftUI

/// Settings → Permissions: each permission pm uses on this device, one per row, with whether it is allowed and the button that gets it
/// allowed (the system's prompt, or System Settings once it has been refused).
struct PermissionsSection: View {
    @State private var model = PermissionsModel.shared

    var body: some View {
        SettingsSection("Permissions") {
            Text("What pm needs from this device to do its job. Nothing here is used until you allow it, and each can be turned off again in the system's own settings.")
                .font(Theme.small).foregroundStyle(Theme.secondary)
            ForEach(AppPermission.available) { permission in
                row(permission)
            }
        }
        // People change these in System Settings and come back, so they are read again while this is on screen.
        .task {
            while !Task.isCancelled {
                await model.refresh()
                try? await Task.sleep(for: .seconds(1.5))
            }
        }
    }

    private func row(_ permission: AppPermission) -> some View {
        // Nothing is shown until the system has answered, so an allowed row never flashes "Not asked yet".
        let state = model.states[permission]
        return LabeledContent {
            HStack(spacing: 10) {
                switch state {
                case nil: EmptyView()
                case .allowed: StatusText("Allowed", icon: "circle-check", color: Theme.success)
                case .denied: StatusText("Not allowed", icon: "circle-x", color: Theme.danger)
                case .notAsked: StatusText("Not asked yet", icon: "circle-dashed", color: Theme.secondary)
                }
                if let state, state != .allowed {
                    Button(state == .denied ? "Open Settings" : "Allow") { Task { await model.allow(permission) } }
                        .accessibilityLabel(state == .denied ? "Open Settings to allow \(permission.title)" : "Allow \(permission.title)")
                }
            }
        } label: {
            Text(permission.title)
            Text(permission.detail)
        }
    }
}
