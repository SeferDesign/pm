import SwiftUI

/// Add client is a sheet over Clients (`ClientFormView`): this is the page's address, which opens it.
struct OnboardingScreen: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        Color.clear.onAppear { router.show(.onboarding) }
    }
}
