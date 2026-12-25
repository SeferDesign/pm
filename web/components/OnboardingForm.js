'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button, Input } from '@seferdesign/ui';
import { NewRepoSection, useNewRepo } from './NewGithubRepo.js';
import { Ruler } from 'lucide-react';

/** Go on to Scope a Project for what was just set up, to have AI propose its tasks and milestones. Off by default. */
function ScopeNext({ on, onChange }) {
  return (
    <fieldset className="form-field form-field-wide">
      <legend className="sr-only">Scope the work</legend>
      <label className="flex items-center gap-2 text-sm" title="AI proposes tasks and milestones next">
        <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
        <Ruler className="size-3.5" aria-hidden="true" />
        Scope the work next
      </label>
    </fieldset>
  );
}

/**
 * Add client: its name, optionally a first project (with a new GitHub repository for it), and whether to scope the work next.
 * Everything else about a client is on its Settings tab.
 */
export default function OnboardingForm({ githubConnected, initialName = '' }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: initialName, project_name: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [repoOn, setRepoOn] = useState(false);
  const [scopeNext, setScopeNext] = useState(false);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));
  // A repository is for the first project, so it is only offered once there is one.
  const wantsRepo = repoOn && Boolean(values.project_name.trim());
  const repo = useNewRepo(values.project_name, wantsRepo && githubConnected);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { name: values.name, project_name: values.project_name };
      if (wantsRepo) {
        if (!repo.payload) throw new Error('Choose who owns the GitHub repository and give it a valid name');
        body.new_github_repo = repo.payload;
      }
      const made = await apiFetch('/onboarding', { method: 'POST', body });
      toast.success(made.client.name, { description: made.message });
      router.push(scopeNext ? `/workflows/scope?client=${made.client.slug}${made.project ? `&project=${made.project.id}` : ''}`
        : made.project ? `/projects/${made.project.id}` : `/clients/${made.client.slug}`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="record-form">
      <label className="form-field form-field-wide">
        <span className="form-label">Client name</span>
        <Input value={values.name} onChange={set('name')} required autoFocus />
      </label>
      <label className="form-field form-field-wide">
        <span className="form-label">First project (optional)</span>
        <Input value={values.project_name} onChange={set('project_name')} />
      </label>
      {values.project_name.trim() ? <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={githubConnected} /> : null}
      <ScopeNext on={scopeNext} onChange={setScopeNext} />
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || (wantsRepo && !repo.payload)}>{busy ? 'Creating…' : 'Create client'}</Button>
      </div>
    </form>
  );
}
