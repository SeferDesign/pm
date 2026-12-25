'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MoreHorizontal, NotebookPen, Ruler, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { NewNoteDialog } from './NewNoteButton.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Button } from '@seferdesign/ui';

/** A project page's rarer actions. */
export default function ProjectMenu({ project }) {
  const router = useRouter();
  const [noting, setNoting] = useState(false);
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
            [
              <DropdownMenuItem key="note" onSelect={() => setNoting(true)}><NotebookPen aria-hidden="true" /> New note</DropdownMenuItem>,
              <DropdownMenuItem key="scope" asChild><Link href={`/workflows/scope?project=${project.id}`}><Ruler aria-hidden="true" /> Scope work</Link></DropdownMenuItem>
            ],
            [<DropdownMenuItem key="remove" variant="destructive" onSelect={remove}><Trash2 aria-hidden="true" /> Remove project</DropdownMenuItem>]
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {noting ? <NewNoteDialog project={project.id} open={noting} onOpenChange={setNoting} /> : null}
    </>
  );
}
