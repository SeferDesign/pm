'use client';

import { useEffect, useRef, useState } from 'react';
import { Folder } from 'lucide-react';
import { launchLabels, registerRepoChooser, repoName } from '../lib/launch.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/**
 * Asks which folder to start work in, for a project that has several. Mounted once; `launch` (lib/launch.js) opens it and
 * waits for the answer.
 */
export default function RepoChooser() {
  const [request, setRequest] = useState(null);
  const answer = useRef(null);

  useEffect(() => registerRepoChooser((next) => new Promise((resolve) => {
    answer.current = resolve;
    setRequest(next);
  })), []);

  function close(repo) {
    answer.current?.(repo);
    answer.current = null;
    setRequest(null);
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => { if (!open) close(null); }}>
      <DialogContent className="max-w-md">
        <DialogTitle>Which folder?</DialogTitle>
        <DialogDescription>This project has more than one. Choose which to use for the {launchLabels[request?.action] || 'work'}.</DialogDescription>
        <ul className="grid gap-1">
          {(request?.repos || []).map((repo) => (
            <li key={repo}>
              <button type="button" onClick={() => close(repo)}
                className="flex w-full items-center gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-accent focus-visible:outline focus-visible:outline-2">
                <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{repoName(repo)}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{repo}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
