import { redirect } from 'next/navigation';

// End of Day is a section of Today now (SDC-281); this keeps old links, bookmarks and the launcher working.
export default function WrapupPage() {
  redirect('/#end-of-day');
}
