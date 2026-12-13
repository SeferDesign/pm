import Link from 'next/link';
import { Compass } from 'lucide-react';
import { Button } from '../components/ui/button.js';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../components/ui/empty.js';
import { Kbd } from '../components/ui/kbd.js';

export const metadata = { title: 'Page Not Found' };

// Shown for an address pm has no page for, and for a page that asked for one that does not exist (inside the app's usual layout, so the
// sidebar is still there to get back with).
export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon"><Compass /></EmptyMedia>
          <EmptyTitle>Page Not Found</EmptyTitle>
          <EmptyDescription>
            There is nothing at this address. It may have moved, or the task, project or client it pointed at may have been deleted.
            Search for it with <Kbd>⌘K</Kbd>, or pick up where you left off.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex flex-row flex-wrap items-center justify-center gap-2">
          <Button asChild><Link href="/">Go to Today</Link></Button>
          <Button asChild variant="outline"><Link href="/tasks">All tasks</Link></Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
