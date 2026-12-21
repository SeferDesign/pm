'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { NewRepoSection, useNewRepo } from './NewGithubRepo.js';
import { Input } from './ui/input.js';
import { Ruler } from 'lucide-react';

const kinds = [
  { value: 'client', title: 'A client', help: 'A new client, and optionally its first project.' },
  { value: 'project', title: 'A project', help: 'A new project for a client you already have.' }
];

/**
 * Sets up a client or a project, all in pm. A client: its name and optionally a first project. A project: a client and a name. Either can
 * also make a GitHub repository for the project (private unless you say otherwise), which the project then follows. A project keeps its
 * tasks in pm until a source is added in its settings. `clients` is the pm clients that are not done.
 */
export default function OnboardingForm({ githubConnected, clients = [] }) {
  const [kind, setKind] = useState('client');
  return (
    <div className="space-y-6">
      <fieldset className="record-form" aria-label="What to onboard">
        <legend className="form-label mb-2">What are you onboarding?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {kinds.map((option) => (
            <label key={option.value} className={`flex cursor-pointer flex-col gap-0.5 rounded-md border p-3 text-sm ${kind === option.value ? 'border-primary bg-accent' : 'border-border'}`}>
              <span className="flex items-center gap-2 font-medium">
                <input type="radio" name="kind" value={option.value} checked={kind === option.value} onChange={() => setKind(option.value)} />
                {option.title}
              </span>
              <span className="text-xs text-muted-foreground">{option.help}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'client' ? <ClientOnboarding githubConnected={githubConnected} /> : <ProjectOnboarding githubConnected={githubConnected} clients={clients} />}
    </div>
  );
}

/** The last step of onboarding: go on to Scope a Project for what was just set up, to have AI propose its tasks and milestones. Off by default. */
function ScopeNext({ on, onChange }) {
  return (
    <fieldset className="form-field form-field-wide">
      <legend className="sr-only">Scope the work</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
        <Ruler className="size-3.5" aria-hidden="true" />
        Scope the work next
      </label>
      <span className="form-help">Opens Scope a Project when this is done: paste a brief, an email or a call, and AI proposes tasks and milestones for you to review. Nothing is made until you confirm.</span>
    </fieldset>
  );
}

function ProjectOnboarding({ githubConnected, clients }) {
  const router = useRouter();
  const [client, setClient] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [repoOn, setRepoOn] = useState(false);
  const [scopeNext, setScopeNext] = useState(false);
  const repo = useNewRepo(name, repoOn && githubConnected);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { kind: 'project', client, project_name: name };
      if (repoOn) {
        if (!repo.payload) throw new Error('Choose who owns the GitHub repository and give it a valid name');
        body.new_github_repo = repo.payload;
      }
      const made = await apiFetch('/onboarding', { method: 'POST', body });
      toast.success(made.project.name, { description: made.message });
      router.push(scopeNext ? `/workflows/scope?client=${made.client.slug}&project=${made.project.id}` : `/projects/${made.project.id}`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="record-form">
      <div className="form-field form-field-wide">
        <span className="form-label">Client</span>
        <RichSelect aria-label="Client" value={client} onValueChange={setClient} placeholder="Choose a client…"
          options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
        <span className="form-help">{clients.length ? 'The project keeps its tasks in pm until you add a source in its settings.' : 'No client yet. Onboard a client first.'}</span>
      </div>
      <label className="form-field form-field-wide">
        <span className="form-label">Project name</span>
        <Input value={name} onChange={(event) => setName(event.target.value)} required placeholder="Website redesign" />
      </label>
      <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={githubConnected} />
      <ScopeNext on={scopeNext} onChange={setScopeNext} />
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || !client || !name.trim() || (repoOn && !repo.payload)}>{busy ? 'Setting up…' : 'Onboard project'}</Button>
      </div>
    </form>
  );
}

function ClientOnboarding({ githubConnected }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: '', project_name: '' });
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
        <Input value={values.project_name} onChange={set('project_name')} placeholder="Website redesign" />
        <span className="form-help">It keeps its tasks in pm. Connect a repository or task lists in the project’s settings afterwards, or make a GitHub repository below.</span>
      </label>
      {values.project_name.trim() ? <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={githubConnected} /> : null}
      <ScopeNext on={scopeNext} onChange={setScopeNext} />
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || (wantsRepo && !repo.payload)}>{busy ? 'Setting up…' : 'Onboard client'}</Button>
      </div>
    </form>
  );
}
