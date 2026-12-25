'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CircleCheck, CircleDot, CirclePause, Layers, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Button, RichSelect } from '@seferdesign/ui';

const statuses = [
  { value: 'active', label: 'Active', icon: <CircleDot className="text-warning" /> },
  { value: 'paused', label: 'Paused', icon: <CirclePause className="text-muted-foreground" /> },
  { value: 'done', label: 'Done', icon: <CircleCheck className="text-success" /> },
  { value: 'all', label: 'All', icon: <Layers /> }
];

/** The Clients list's one filter, which acts at once, and its rarer actions. */
export default function ClientListActions({ status }) {
  const router = useRouter();
  return (
    <>
      <RichSelect aria-label="Status" className="w-32" value={status} options={statuses} onValueChange={(value) => router.push(value === 'active' ? '/clients' : `/clients?status=${value}`)} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild><Link href="/workflows/client-pause"><CirclePause aria-hidden="true" /> Hand off or pause</Link></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
