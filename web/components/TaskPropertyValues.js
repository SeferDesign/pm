'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FolderInput, ChevronDown, ExternalLink, FolderKanban } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget, sourceLabels } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import MoveDialog from './MoveDialog.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Button } from '@seferdesign/ui';

/** The project on a task's own page: a menu to open it or move the task to another of the client's (or, through the dialog, any). */
export function ProjectMenuValue({ task, change }) {
  const [projects, setProjects] = useState([]);
  const [moving, setMoving] = useState(false);
  return (
    <>
      <DropdownMenu onOpenChange={(open) => { if (open && !projects.length && task.client_slug) apiFetch(`/projects?client=${task.client_slug}`).then(setProjects, () => {}); }}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7 px-2"><FolderKanban aria-hidden="true" /><span className="font-normal">{task.project_name}</span><ChevronDown className="opacity-60" aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuGroups groups={[
            [<DropdownMenuItem key="open" asChild><Link href={`/projects/${task.project_id}`}><ExternalLink /> Open project</Link></DropdownMenuItem>],
            projects.filter((project) => project.id !== task.project_id).map((project) => <DropdownMenuItem key={project.id} onSelect={() => change({ project: project.id })}><FolderKanban /> {project.name}</DropdownMenuItem>),
            [<DropdownMenuItem key="other" onSelect={() => setMoving(true)}><FolderInput /> Another project…</DropdownMenuItem>]
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {moving ? <MoveDialog task={task} open={moving} onOpenChange={setMoving} onMove={(project) => change({ project })} /> : null}
    </>
  );
}

/** The source's logo, which opens the task there; a task with no address says its source in words. */
export function SourceLink({ task, href }) {
  const name = `${sourceLabels[task.source] || task.source}${task.kind === 'pr' ? ' pull request' : ''}`;
  if (!href) return <><BrandIcon source={task.source} className="size-3.5 shrink-0" /><span>{name}</span></>;
  return (
    <a href={href} {...linkTarget(href)} aria-label={`Open in ${name}`} title={`Open in ${name}`} className="inline-flex items-center rounded-sm p-0.5 hover:bg-accent">
      <BrandIcon source={task.source} className="size-4 shrink-0" />
    </a>
  );
}
