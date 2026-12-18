'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { NewRepoSection, useNewRepo } from './NewGithubRepo.js';
import { Input } from './ui/input.js';
import { Ruler } from 'lucide-react';

export const teamKey = (team) => `${team.account_id ?? ''}:${team.id}`;

const kinds = [
  { value: 'client', title: 'A client', help: 'A new client, and optionally its first project.' },
  { value: 'project', title: 'A project', help: 'A new project for a client that is already a Linear initiative.' }
];

/**
 * Sets up a client or a project. A client: its name, whether the work is managed internally (in Linear) or externally,
 * and optionally a first project; internal makes the client's Linear initiative, and the project in it (in the team you
 * pick), before pm's own client and project, which are tied to them. A project: a client that is already tied to a Linear
 * initiative and a name; the project is made in Linear, inside that initiative, and pm's project follows it. Either can also
 * make a GitHub repository for the project (private unless you say otherwise), which the project then follows.
 * `clients` is the pm clients tied to a Linear initiative.
 */
export default function OnboardingForm({ linearConnected, githubConnected, clients = [] }) {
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
      {kind === 'client' ? <ClientOnboarding linearConnected={linearConnected} githubConnected={githubConnected} /> : <ProjectOnboarding linearConnected={linearConnected} githubConnected={githubConnected} clients={clients} />}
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

/** Loads the Linear teams once `wanted` is true. Returns { teams, error }. */
export function useLinearTeams(wanted, onError) {
  const [teams, setTeams] = useState(null);
  useEffect(() => {
    if (!wanted || teams) return undefined;
    let live = true;
    apiFetch('/accounts/linear/locations').then((found) => {
      if (!live) return;
      setTeams(found.locations.filter((location) => location.kind === 'team'));
      if (!found.locations.some((location) => location.kind === 'team') && found.problems?.length) onError(found.problems[0]);
    }).catch((failure) => live && onError(failure.message));
    return () => { live = false; };
  }, [wanted, teams, onError]);
  return teams;
}

/**
 * The Linear teams a project of `client` (a pm client tied to an initiative) can be made in: only those of the Linear account that has the
 * initiative, with the team chosen when there is just one. `wanted` is when they are worth loading. Returns { teams, team, setTeam, chosen }
 * (`teams` is null while loading).
 */
export function useInitiativeTeams(client, wanted, onError) {
  const [team, setTeam] = useState('');
  const [initiatives, setInitiatives] = useState(null);
  const loaded = useLinearTeams(wanted, onError);
  useEffect(() => {
    if (!wanted || initiatives) return undefined;
    let live = true;
    apiFetch('/accounts/linear/initiatives').then((found) => live && setInitiatives(found.initiatives)).catch(() => live && setInitiatives([]));
    return () => { live = false; };
  }, [wanted, initiatives]);
  const account = initiatives?.find((item) => item.id === client?.linear_initiative?.id)?.account_id ?? null;
  const teams = useMemo(() => (loaded && initiatives ? loaded.filter((item) => account === null || item.account_id === account) : null), [loaded, initiatives, account]);
  useEffect(() => {
    if (teams?.length === 1) setTeam(teamKey(teams[0]));
    else if (teams && !teams.some((item) => teamKey(item) === team)) setTeam('');
  }, [teams, team]);
  return { teams, team, setTeam, chosen: teams?.find((item) => teamKey(item) === team) || null };
}

export function TeamSelect({ teams, team, setTeam, help }) {
  const accounts = new Set((teams || []).map((item) => item.account)).size;
  return (
    <div className="form-field form-field-wide">
      <span className="form-label">Linear team</span>
      <RichSelect aria-label="Linear team" value={team} onValueChange={setTeam} disabled={!teams} placeholder={teams ? 'Choose…' : 'Loading…'}
        options={(teams || []).map((item) => ({
          value: teamKey(item), label: item.name, description: `${item.id}${accounts > 1 ? ` · ${item.account}` : ''}`, icon: <BrandIcon source="linear" title="Linear" />
        }))} />
      <span className="form-help">{help}</span>
    </div>
  );
}

function ProjectOnboarding({ linearConnected, githubConnected, clients }) {
  const router = useRouter();
  const [client, setClient] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [repoOn, setRepoOn] = useState(false);
  const [scopeNext, setScopeNext] = useState(false);
  const repo = useNewRepo(name, repoOn && githubConnected);
  const chosenClient = clients.find((item) => item.slug === client) || null;
  // The project goes in the initiative's own Linear account, so only that account's teams are offered.
  const { teams: offered, team, setTeam, chosen } = useInitiativeTeams(chosenClient, linearConnected && Boolean(client), setError);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!chosen) throw new Error('Choose the Linear team the project belongs to');
      const body = { kind: 'project', client, project_name: name, linear_team: chosen.id };
      if (chosen.account_id) body.linear_account = chosen.account_id;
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
          options={clients.map((item) => ({ value: item.slug, label: item.name, description: item.linear_initiative.name || undefined, icon: <ColorDot color={item.color} /> }))} />
        <span className="form-help">
          {clients.length
            ? 'Only clients that are a Linear initiative are listed. The project is made in Linear, inside the client’s initiative, and pm’s project follows it.'
            : 'No client is tied to a Linear initiative yet. Onboard a client managed internally, or tie an existing one to an initiative on its page.'}
        </span>
        {!linearConnected ? <span className="form-error text-sm text-danger">No Linear account is connected. Connect one under Accounts first.</span> : null}
      </div>
      <label className="form-field form-field-wide">
        <span className="form-label">Project name</span>
        <Input value={name} onChange={(event) => setName(event.target.value)} required placeholder="Website redesign" />
      </label>
      {client ? <TeamSelect teams={offered} team={team} setTeam={setTeam} help="The Linear team the new project belongs to." /> : null}
      <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={githubConnected} />
      <ScopeNext on={scopeNext} onChange={setScopeNext} />
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || !linearConnected || !client || !name.trim() || (repoOn && !repo.payload)}>{busy ? 'Setting up…' : 'Onboard project'}</Button>
      </div>
    </form>
  );
}

function ClientOnboarding({ linearConnected, githubConnected }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: '', management: 'internal', project_name: '' });
  const [team, setTeam] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [repoOn, setRepoOn] = useState(false);
  const [scopeNext, setScopeNext] = useState(false);
  const internal = values.management === 'internal';
  const needsTeam = internal && Boolean(values.project_name.trim());
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));
  const teams = useLinearTeams(needsTeam, setError);
  // A repository is for the first project, so it is only offered once there is one.
  const wantsRepo = repoOn && Boolean(values.project_name.trim());
  const repo = useNewRepo(values.project_name, wantsRepo && githubConnected);
  useEffect(() => { if (teams?.length === 1) setTeam(teamKey(teams[0])); }, [teams]);
  const chosen = useMemo(() => teams?.find((item) => teamKey(item) === team) || null, [teams, team]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { name: values.name, management: values.management, project_name: values.project_name };
      if (needsTeam) {
        if (!chosen) throw new Error('Choose the Linear team the project belongs to');
        body.linear_team = chosen.id;
        if (chosen.account_id) body.linear_account = chosen.account_id;
      }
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
      <fieldset className="form-field form-field-wide">
        <legend className="form-label mb-2">Project management</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="management" checked={internal} onChange={() => setValues((previous) => ({ ...previous, management: 'internal' }))} />
          Internal: we manage the work in Linear
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="management" checked={!internal} onChange={() => setValues((previous) => ({ ...previous, management: 'external' }))} />
          External: the client manages it, or it lives somewhere else
        </label>
        <span className="form-help">
          {internal
            ? 'Makes a Linear initiative with the client’s name, and a Linear project in it for the project below. pm’s client and project are tied to them.'
            : 'Only adds the client and project to pm. Connect their repository or task lists in the project’s settings afterwards.'}
        </span>
        {internal && !linearConnected ? <span className="form-error text-sm text-danger">No Linear account is connected. Connect one under Accounts first.</span> : null}
      </fieldset>
      <label className="form-field form-field-wide">
        <span className="form-label">First project (optional)</span>
        <Input value={values.project_name} onChange={set('project_name')} placeholder="Website redesign" />
      </label>
      {needsTeam ? <TeamSelect teams={teams} team={team} setTeam={setTeam} help="The Linear team the new project belongs to." /> : null}
      {values.project_name.trim() ? <NewRepoSection repo={repo} on={repoOn} onChange={setRepoOn} connected={githubConnected} /> : null}
      <ScopeNext on={scopeNext} onChange={setScopeNext} />
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || (internal && !linearConnected) || (wantsRepo && !repo.payload)}>{busy ? 'Setting up…' : 'Onboard client'}</Button>
      </div>
    </form>
  );
}
