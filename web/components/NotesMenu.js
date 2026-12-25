'use client';

import Link from 'next/link';
import { Handshake, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Button } from '@seferdesign/ui';

/** The Notes page's rarer ways to start a note. */
export default function NotesMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link href="/workflows/meeting"><Handshake aria-hidden="true" /> New meeting</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
