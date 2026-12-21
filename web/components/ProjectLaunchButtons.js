'use client';

import { Code, SquareTerminal } from 'lucide-react';
import { launch } from '../lib/launch.js';
import { Button } from '@seferdesign/ui';

/** Open a project's repository in the terminal or the editor you chose in Settings, through `pm agent`. */
export default function ProjectLaunchButtons({ project }) {
  const disabled = !project.repos?.length;
  const title = disabled ? 'Set a repository folder first' : undefined;
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ projectId: project.id, action: 'terminal', repos: project.repos })}>
        <SquareTerminal aria-hidden="true" /> Open in terminal
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ projectId: project.id, action: 'editor', repos: project.repos })}>
        <Code aria-hidden="true" /> Open in editor
      </Button>
    </>
  );
}
