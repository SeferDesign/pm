'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Ruler } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { Button, ColorPicker, Input } from '@seferdesign/ui';
import { NewRepoSection, useNewRepo } from './NewGithubRepo.js';
import { GithubReposField, TargetsField } from './ProjectFormFields.js';

/**
 * Add client: its name and color, optionally a first project (following a GitHub repository, ClickUp list or Linear project you have,
 * or with a new repository), and whether to go on to scoping it. Everything else about a client is on its Settings tab. `clients` are
 * those there are, so a name already taken is said as it is typed; `sources` says which are connected.
 */
export default function OnboardingForm({ sources = {}, clients = [], initialName = '', onCancel }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: initialName, color: '', project_name: '' });
  const [linked, setLinked] = useState({ github_repos: [], clickup_targets: [], linear_targets: [] });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [repoOn, setRepoOn] = useState(false);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));
  const link = (field) => (items) => setLinked((previous) => ({ ...previous, [field]: items }));
  const project = values.project_name.trim();
  // A repository is for the first project, so it is only offered once there is one; a linked one takes its place.
  const wantsRepo = repoOn && Boolean(project) && !linked.github_repos.length;
  const repo = useNewRepo(values.project_name, wantsRepo && Boolean(sources.github));
  const same = clients.find((client) => client.name.trim().toLowerCase() === values.name.trim().toLowerCase());

  async function submit(event) {
    event.preventDefault();
    const scope = event.nativeEvent.submitter?.value === 'scope';
    setBusy(true);
    setError(null);
    try {
      const body = { name: values.name, project_name: values.project_name, ...(values.color && { color: values.color }) };
      if (project) for (const [field, items] of Object.entries(linked)) if (items.length) body[field] = items;
      if (wantsRepo) {
        if (!repo.payload) throw new Error('Choose who owns the GitHub repository and give it a valid name');
        body.new_github_repo = repo.payload;
      }
      const made = await apiFetch('/onboarding', { method: 'POST', body });
      toast.success(made.client.name, { description: made.message });
      router.push(scope ? `/workflows/scope?client=${made.client.slug}${made.project ? `&project=${made.project.id}` : ''}`
        : made.project ? `/projects/${made.project.id}` : `/clients/${made.client.slug}`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const blocked = busy || Boolean(same) || (wantsRepo && !repo.payload);
  return (
    <form onSubmit={submit} className="grid gap-4">
      <label className="grid gap-1 text-sm">
        <span className="form-label">Client name</span>
        <Input value={values.name} onChange={set('name')} required autoFocus />
        {same ? <span className="text-danger" role="alert">Already a client: <Link href={`/clients/${same.slug}`} className="underline underline-offset-4">{same.name}</Link></span> : null}
      </label>
      <div className="grid gap-1 text-sm">
        <span className="form-label">Color</span>
        <ColorPicker aria-label="Client color" value={values.color} onChange={(color) => setValues((previous) => ({ ...previous, color: color || '' }))} />
      </div>
      <label className="grid gap-1 text-sm">
        <span className="form-label">First project (optional)</span>
        <Input value={values.project_name} onChange={set('project_name')} />
      </label>
      {project ? (
        <>
          {sources.github ? <GithubReposField projectName={values.project_name} repos={linked.github_repos} onChange={link('github_repos')} /> : null}
          {sources.clickup ? <TargetsField provider="clickup" label="ClickUp lists" placeholder="Search, or paste a ClickUp URL" targets={linked.clickup_targets} onChange={link('clickup_targets')} /> : null}
          {sources.linear ? <TargetsField provider="linear" label="Linear teams and projects" placeholder="Search, or paste a Linear URL" targets={linked.linear_targets} onChange={link('linear_targets')} /> : null}
          {linked.github_repos.length ? null : <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={Boolean(sources.github)} />}
        </>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button> : null}
        {/* Return in a field takes the first submit button in the form, so Create client is first and drawn last. */}
        <Button type="submit" className="order-last" disabled={blocked}><Plus aria-hidden="true" /> {busy ? 'Creating…' : 'Create client'}</Button>
        <Button type="submit" variant="outline" value="scope" disabled={blocked}><Ruler aria-hidden="true" /> Create and scope</Button>
      </div>
    </form>
  );
}
