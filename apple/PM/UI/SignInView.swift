import AuthenticationServices
import SeferUI
import SeferBrand
import SwiftUI

/// Shown in place of the window when the server says you are signed out.
struct SignInView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    @State private var server = ""
    @State private var isWorking = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 18) {
            Lucide("list-todo", size: 34).foregroundStyle(Theme.accent)
            Text("Sign in to pm").font(.system(size: 20, weight: .semibold))
            Text("This opens pm\u{2019}s sign-in page in a secure sheet, so saved passwords, passkeys and two-factor codes work as they do on the web.")
                .font(Theme.small).foregroundStyle(Theme.secondary).multilineTextAlignment(.center).frame(maxWidth: 380)
            TextField("Server address", text: $server, prompt: Text(Connection.defaultServer)).textFieldStyle(.roundedBorder).frame(maxWidth: 340)
            Button { Task { await signIn() } } label: {
                if isWorking { ProgressView().controlSize(.small) } else { Text("Sign in") }
            }
            .buttonStyle(.prominent).keyboardShortcut(.return, modifiers: []).disabled(isWorking)
            if let error { Text(error).font(Theme.small).foregroundStyle(Theme.danger).frame(maxWidth: 380) }
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.canvas)
        .onAppear { server = session.connection.url }
    }

    private func signIn() async {
        guard !isWorking else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            let session = webAuthenticationSession
            try await self.session.signIn(server: server.trimmingCharacters(in: .whitespacesAndNewlines)) { url in
                try await session.authenticate(using: url, callback: .customScheme(AppLink.scheme), additionalHeaderFields: [:])
            }
        } catch let failure as ASWebAuthenticationSessionError where failure.code == .canceledLogin {
            // The sheet was closed; nothing to report.
        } catch {
            self.error = error.localizedDescription
        }
    }
}
