'use client';

import { Code, SquareTerminal } from 'lucide-react';
import { launch } from '../lib/launch.js';
import { Button } from './ui/button.js';

/** Open a project's repository in Rex or the editor, through `pm agent`. */
export default function ProjectLaunchButtons({ project }) {
  const disabled = !project.repos?.length;
  const title = disabled ? 'Set a repository folder first' : undefined;
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ projectId: project.id, action: 'rex', repos: project.repos })}>
        <SquareTerminal aria-hidden="true" /> Rex
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ projectId: project.id, action: 'editor', repos: project.repos })}>
        <Code aria-hidden="true" /> Editor
      </Button>
    </>
  );
}
