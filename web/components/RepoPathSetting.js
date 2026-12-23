'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { pickPath } from '../lib/pick.js';
import { PathField } from './ProjectFormFields.js';
import { Button } from '@seferdesign/ui';

/**
 * Where pm's own repository is on your Mac (`pm_repo`, shared with the Apple apps). With it set, "Update available" in the iPhone and iPad
 * app updates from it through pm agent (the Mac app uses sdc-update and does not need it). Saved when you leave the field or choose a folder.
 */
export default function RepoPathSetting({ value }) {
  const router = useRouter();
  const [saved, setSaved] = useState(value || '');
  const [path, setPath] = useState(value || '');
  const [busy, setBusy] = useState(false);
  async function save(next) {
    const clean = next.trim();
    if (clean === saved) return;
    setBusy(true);
    try {
      const result = await apiFetch('/settings', { method: 'PATCH', body: { pm_repo: clean } });
      setSaved(result.pm_repo || '');
      setPath(result.pm_repo || '');
      toast.success('Saved', { description: result.pm_repo ? `pm repository: ${result.pm_repo}` : 'pm repository: none' });
      router.refresh();
    } catch (error) {
      setPath(saved);
      toast.error('Could not save', { description: error.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2">
      <span className="text-muted-foreground">pm repository on your Mac</span>
      <div className="flex flex-wrap items-start gap-2" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) save(path); }}>
        <div className="min-w-0 flex-1">
          <PathField id="pm-repo-path" label="pm repository on your Mac" value={path} onChange={(event) => setPath(event.target.value)} placeholder="/Users/you/sites/pm"
            onChoose={async () => {
              const chosen = await pickPath({ kind: 'folder', prompt: 'Choose where pm\'s repository is', start: path || '~/sites' });
              if (chosen) { setPath(chosen); await save(chosen); }
            }} />
        </div>
        {saved && !busy ? <Button type="button" variant="ghost" onClick={() => { setPath(''); save(''); }}>Clear</Button> : null}
      </div>
    </div>
  );
}
