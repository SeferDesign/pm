import { redirect } from 'next/navigation';

// Onboarding is Add client now; this keeps old links and bookmarks working.
export default function OnboardingMoved() {
  redirect('/clients/new');
}
