import { redirect } from 'next/navigation';

// The Weekly Review is part of Week now (SDC-281): a week that is over shows the review. Old links open last week.
export default function ReviewPage() {
  redirect('/week');
}
