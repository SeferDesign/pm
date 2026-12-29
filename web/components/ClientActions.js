'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CirclePause, FolderKanban, MoreHorizontal, NotebookPen, Plus, Settings, SquareCheck, Text } from 'lucide-react';
import { toast } from 'sonner';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';
import { copyWeeklySummary } from '../lib/update-sent.js';
import BrandIcon from './BrandIcon.js';
import { useSelectionStart } from './BulkBar.js';
import NewTaskDialog from './NewTaskDialog.js';
import { SummaryDialog } from './SummaryPanel.js';

/** A client page's header: copy this week's summary, add a task, and everything else in a menu. */
export default function ClientActions({ client, links = [] }) {
  const router = useRouter();
  const startSelecting = useSelectionStart();
  const [copying, setCopying] = useState(false);
  const page = (tab) => `/clients/${client.slug}?tab=${tab}`;

  async function copy() {
    setCopying(true);
    try {
      await copyWeeklySummary(client.slug);
      toast.success('Copied');
      router.refresh();
    } catch (error) {
      toast.error('Could not copy', { description: error.message });
    } finally {
      setCopying(false);
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={copy} disabled={copying}>Copy weekly summary</Button>
      <NewTaskDialog icon client={{ slug: client.slug }} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroups groups={[
            startSelecting ? [<DropdownMenuItem key="select" onSelect={startSelecting}><SquareCheck aria-hidden="true" /> Select</DropdownMenuItem>] : [],
            [
              <DropdownMenuItem key="projects" asChild><Link href={page('projects')}><FolderKanban aria-hidden="true" /> Projects</Link></DropdownMenuItem>,
              <DropdownMenuItem key="summary" asChild><Link href={page('summary')}><Text aria-hidden="true" /> Summary</Link></DropdownMenuItem>,
              <DropdownMenuItem key="notes" asChild><Link href={page('notes')}><NotebookPen aria-hidden="true" /> Notes</Link></DropdownMenuItem>,
              <DropdownMenuItem key="settings" asChild><Link href={page('settings')}><Settings aria-hidden="true" /> Settings</Link></DropdownMenuItem>
            ],
            [
              <DropdownMenuItem key="add" asChild><Link href={`/projects/new?client=${client.slug}`}><Plus aria-hidden="true" /> Add project</Link></DropdownMenuItem>,
              <DropdownMenuItem key="pause" asChild><Link href={`/workflows/client-pause?client=${client.slug}`}><CirclePause aria-hidden="true" /> {client.status === 'paused' ? 'Resume or hand off' : 'Hand off or pause'}</Link></DropdownMenuItem>
            ],
            links.map((item) => <DropdownMenuItem key={item.href} asChild><a href={item.href} {...(item.external ? { target: '_blank', rel: 'noreferrer' } : {})}><BrandIcon source={item.source} /> {item.label}</a></DropdownMenuItem>)
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Under "Last update sent": the way to this week's. */
export function DraftUpdate({ client }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="w-fit cursor-pointer rounded-sm font-semibold text-primary hover:underline">Draft this week&apos;s</button>
      {open ? <SummaryDialog client={client.slug} name={client.name} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
