'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MoreHorizontal, NotebookPen, Ruler, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { useStartNote } from './NewNoteButton.js';
import { useProjectActions } from './ProjectActions.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Button } from '@seferdesign/ui';

/** A project page's rarer actions. */
export default function ProjectMenu({ project, pinned = false }) {
  const router = useRouter();
  const [startNote] = useStartNote({ project: project.id });
  const { statusItems, dateItem, pinItem, dialogs } = useProjectActions(project, { pinned });
  async function remove() {
    if (!window.confirm(`Remove ${project.name} from pm?`)) return;
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'DELETE' });
      router.push('/projects');
      router.refresh();
    } catch (failure) {
      toast.error('Could not remove the project', { description: failure.message });
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroups groups={[
            [...statusItems, dateItem, pinItem],
            [
              <DropdownMenuItem key="note" onSelect={startNote}><NotebookPen aria-hidden="true" /> New note</DropdownMenuItem>,
              <DropdownMenuItem key="scope" asChild><Link href={`/workflows/scope?project=${project.id}`}><Ruler aria-hidden="true" /> Scope work</Link></DropdownMenuItem>
            ],
            [<DropdownMenuItem key="remove" variant="destructive" onSelect={remove}><Trash2 aria-hidden="true" /> Remove project</DropdownMenuItem>]
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
