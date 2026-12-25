'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@seferdesign/ui';

/** A long list's first `limit` rows and the button for the rest: [the rows to show, the button or null]. No limit shows them all. */
export function useShowMore(rows, limit) {
  const [all, setAll] = useState(false);
  if (!limit || all || rows.length <= limit) return [rows, null];
  return [rows.slice(0, limit), (
    <Button key="more" type="button" variant="ghost" size="sm" className="justify-self-start text-muted-foreground" onClick={() => setAll(true)}>
      <ChevronDown aria-hidden="true" /> Show more
    </Button>
  )];
}
