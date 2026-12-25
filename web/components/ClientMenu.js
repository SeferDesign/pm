'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Clipboard, MoreHorizontal, Plus } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';
import { SummaryDialog } from './SummaryPanel.js';

/** A client page's rarer actions. */
export default function ClientMenu({ client }) {
  const [summarizing, setSummarizing] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild><Link href={`/projects/new?client=${client.slug}`}><Plus aria-hidden="true" /> Add project</Link></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSummarizing(true)}><Clipboard aria-hidden="true" /> Copy weekly summary…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {summarizing ? <SummaryDialog client={client.slug} name={client.name} onClose={() => setSummarizing(false)} /> : null}
    </>
  );
}
