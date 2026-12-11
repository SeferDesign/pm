import { redirect } from 'next/navigation';

// Onboarding is one of the Workflows now; this keeps old links and bookmarks working.
export default function OnboardingMoved() {
  redirect('/workflows/onboarding');
}
