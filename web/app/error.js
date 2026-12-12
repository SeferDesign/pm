'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { Button } from '../components/ui/button.js';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../components/ui/empty.js';

// Shown when a page breaks while it draws (a problem in pm, not a failed request: those are said on the page itself). It sits
// inside the app's layout, so the sidebar stays and the person can go somewhere else or try again.
export default function PageError({ error, retry }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="alert">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon"><TriangleAlert /></EmptyMedia>
          <EmptyTitle>Something went wrong on this page</EmptyTitle>
          <EmptyDescription>
            pm could not draw it. Trying again often fixes it; if it does not, the details are in the log
            {error?.digest ? <> under <code className="text-xs">{error.digest}</code></> : null}.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex flex-row flex-wrap items-center justify-center gap-2">
          <Button onClick={() => retry()}>Try again</Button>
          <Button asChild variant="outline"><Link href="/">Go to Today</Link></Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
