'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { FolderOpen, GitPullRequest, GitPullRequestClosed, Lock, Plus, Users, X } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { targetLabel } from '../lib/format.js';
import { pickPath } from '../lib/pick.js';
import { agentAppOptions } from './agentApps.js';
import BrandIcon from './BrandIcon.js';
import Combobox from './Combobox.js';
import NewRepoDialog from './NewGithubRepo.js';
import NotesPathField from './NotesPathField.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

const fields = ['name', 'status', 'description', 'repos', 'base_branch', 'instructions', 'agent_provider', 'agent_model', 'agent_app', 'auto_pr', 'github_repos', 'github_account_id', 'clickup_targets', 'clickup_account_id', 'linear_targets', 'linear_account_id', 'jira_targets', 'jira_account_id', 'assigned_only', 'notes_file'];

const kindLabels = { list: 'List', folder: 'Folder', space: 'Space', team: 'Team', project: 'Project' };

/**
 * The ClickUp lists, folders and spaces, or Linear teams and projects, a project follows: picked from what the connected
 * accounts can see, or typed (the API checks typed ones when the form is saved).
 */
function TargetsField({ provider, label, placeholder, help, targets, onChange, tie = null }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const value = draft.trim();
    if (!value) return;
    onChange([...targets, value]);
    setDraft('');
  };
  const followed = new Set(targets.filter((target) => typeof target === 'object').map((target) => `${target.kind}:${target.id}`));
  const choose = (location) => {
    if (!followed.has(`${location.kind}:${location.id}`)) onChange([...targets, { kind: location.kind, id: location.id, name: location.name }]);
    setDraft('');
  };
  return (
    <div className="form-field form-field-wide">
      <span className="form-label">{label}</span>
      {targets.length ? (
        <ul className="flex flex-wrap gap-2">
          {targets.map((target, index) => (
            <li key={typeof target === 'string' ? `new-${target}-${index}` : `${target.kind}-${target.id}`} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1 text-sm">
              {targetLabel(target)}
              <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Remove ${targetLabel(target)}`}
                onClick={() => onChange(targets.filter((_, position) => position !== index))}>
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Combobox
            value={draft}
            onValueChange={setDraft}
            placeholder={placeholder}
            load={async (refresh) => {
              const { locations, problems } = await apiFetch(`/accounts/${provider}/locations${refresh ? '?refresh=true' : ''}`);
              if (!tie) return { items: locations, problems };
              // What the client is tied to comes first, marked as such.
              const inside = await tie.belongs(locations);
              const tagged = locations.map((item) => (inside.has(`${item.kind}:${item.id}`) ? { ...item, tied: tie.name } : item));
              return { items: [...tagged.filter((item) => item.tied), ...tagged.filter((item) => !item.tied)], problems };
            }}
            matches={(item, query) => !followed.has(`${item.kind}:${item.id}`) && (!query || `${item.name} ${item.path}`.toLowerCase().includes(query))}
            itemKey={(item) => `${item.kind}:${item.id}`}
            renderItem={(item) => (
              <div className="min-w-0">
                <div className="truncate"><span className="text-muted-foreground">{kindLabels[item.kind]}</span> {item.name}</div>
                <div className="truncate text-xs text-muted-foreground">{item.tied ? `In ${item.tied} · ` : ''}{item.path}</div>
              </div>
            )}
            onSelect={choose}
          />
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={!draft.trim()}>Add</Button>
      </div>
      <span className="form-help">{help}</span>
    </div>
  );
}

/** The GitHub repositories a project follows: picked from what the connected accounts can see, or typed as owner/name. */
function GithubReposField({ repos, onChange, projectName }) {
  const [draft, setDraft] = useState('');
  const has = (name) => repos.some((repo) => repo.toLowerCase() === name.toLowerCase());
  const add = (name) => {
    const value = name.trim();
    if (value && !has(value)) onChange([...repos, value]);
    setDraft('');
  };
  return (
    <div className="form-field form-field-wide">
      <label className="form-label" htmlFor="project-github-repo">Repositories</label>
      {repos.length ? (
        <ul className="flex flex-wrap gap-2">
          {repos.map((repo, index) => (
            <li key={repo} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1 text-sm">
              <BrandIcon source="github" className="size-3.5" />{repo}
              <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Remove ${repo}`}
                onClick={() => onChange(repos.filter((_, position) => position !== index))}>
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Combobox
            id="project-github-repo"
            value={draft}
            onValueChange={setDraft}
            placeholder="Search your repositories, or owner/name"
            load={async (refresh) => {
              const { repos: found, problems } = await apiFetch(`/accounts/github/repos${refresh ? '?refresh=true' : ''}`);
              return { items: found, problems };
            }}
            matches={(repo, query) => !has(repo.full_name) && (!query || repo.full_name.toLowerCase().includes(query))}
            itemKey={(repo) => repo.full_name}
            renderItem={(repo) => (
              <div className="flex min-w-0 items-center gap-2">
                <BrandIcon source="github" className="size-3.5" />
                <span className="truncate">{repo.full_name}</span>
                {repo.private ? <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" /> : null}
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{repo.account}</span>
              </div>
            )}
            onSelect={(repo) => add(repo.full_name)}
          />
        </div>
        <Button type="button" variant="outline" onClick={() => add(draft)} disabled={!draft.trim()}>Add</Button>
        <NewRepoDialog projectName={projectName} onCreated={add} />
      </div>
      <span className="form-help">Pick one, type owner/name and press Add, or make a new one. A project that combines several repositories follows the issues and pull requests of each.</span>
    </div>
  );
}

/** Which connected account reads the repository or list: one in particular, or any that can see it. */
function AccountSelect({ provider, label, accounts, value, onChange }) {
  const options = accounts.filter((account) => account.provider === provider);
  if (!options.length) return null;
  return (
    <div className="form-field">
      <span className="form-label">{label} account</span>
      <RichSelect aria-label={`${label} account`} value={String(value ?? '')} onValueChange={onChange}
        options={[
          { value: '', label: 'Any connected account', icon: <BrandIcon source={provider} /> },
          ...options.map((account) => ({
            value: String(account.id), label: account.login, description: account.name && account.name !== account.login ? account.name : undefined,
            icon: account.avatar_url ? <img src={account.avatar_url} alt="" className="size-4 shrink-0 rounded-full" /> : <BrandIcon source={provider} />
          }))
        ]} />
    </div>
  );
}

/** A path field with a Choose… button that opens a Finder dialog on the Mac (through pm agent). */
function PathField({ id, value, onChange, placeholder, onChoose, chooseLabel = 'Choose…' }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Input id={id} value={value} onChange={onChange} placeholder={placeholder} className="min-w-40 flex-1 font-mono text-xs" />
      <Button type="button" variant="outline" disabled={busy} onClick={async () => { setBusy(true); await onChoose(); setBusy(false); }}>
        <FolderOpen aria-hidden="true" /> {busy ? 'Waiting…' : chooseLabel}
      </Button>
    </div>
  );
}

/** The folders on the Mac a project's agents work in: one is the usual case, and a project that combines repos has several. */
function ReposField({ repos, onChange, projectName }) {
  const rows = repos.length ? repos : [''];
  const change = (index, path) => onChange(rows.map((row, position) => (position === index ? path : row)));
  return (
    <div className="form-field form-field-wide">
      <span className="form-label">Repository folders</span>
      {rows.map((path, index) => (
        <div key={index} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <PathField id={`project-repo-path-${index}`} value={path} onChange={(event) => change(index, event.target.value)} placeholder="/Users/you/sites/client/app"
              onChoose={async () => {
                const chosen = await pickPath({ kind: 'folder', prompt: `Choose a repository folder for ${projectName || 'this project'}`, start: path || rows.findLast((row) => row) || '~/sites' });
                if (chosen) change(index, chosen);
              }} />
          </div>
          {rows.length > 1 ? (
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove folder ${index + 1}`} onClick={() => onChange(rows.filter((_, position) => position !== index))}><X aria-hidden="true" /></Button>
          ) : null}
        </div>
      ))}
      <div><Button type="button" variant="outline" size="sm" disabled={!rows.at(-1)?.trim()} onClick={() => onChange([...rows, ''])}><Plus aria-hidden="true" /> Add another folder</Button></div>
      <span className="form-help">The folders on your Mac. Needed to start agents, Rex tabs and the editor. With more than one, starting work asks which folder; the first is listed first.</span>
    </div>
  );
}

/** One titled card of the form, with a line saying what its fields are for. */
function FormSection({ title, description, children }) {
  return (
    <section className="rounded-lg border border-border bg-card">
      <header className="border-b border-border px-4 py-3 sm:px-5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </header>
      <div className="grid grid-cols-1 items-start gap-x-6 gap-y-5 p-4 sm:grid-cols-2 sm:p-5">{children}</div>
    </section>
  );
}

/**
 * The task sources a project can read from. `has` says whether the project reads from one already (a place followed, or an
 * account chosen); `clear` is what removing the source empties.
 */
const taskSources = [
  { key: 'github', name: 'GitHub', has: (values) => values.github_repos.length > 0 || Boolean(values.github_account_id), clear: { github_repos: [], github_account_id: '' } },
  { key: 'clickup', name: 'ClickUp', has: (values) => values.clickup_targets.length > 0 || Boolean(values.clickup_account_id), clear: { clickup_targets: [], clickup_account_id: '' } },
  { key: 'linear', name: 'Linear', has: (values) => values.linear_targets.length > 0 || Boolean(values.linear_account_id), clear: { linear_targets: [], linear_account_id: '' } },
  { key: 'jira', name: 'Jira', has: (values) => values.jira_targets.length > 0 || Boolean(values.jira_account_id), clear: { jira_targets: [], jira_account_id: '' } }
];

/** What a project reads from one source, under the source's own logo: its places and the account that reads them. */
function SourceGroup({ source, name, onRemove, children }) {
  return (
    <div className="form-field-wide col-span-full grid grid-cols-1 items-start gap-x-6 gap-y-5 border-t border-border pt-4 first:border-0 first:pt-0 sm:grid-cols-2">
      <div className="col-span-full flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-medium"><BrandIcon source={source} className="size-4" />{name}</h4>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={onRemove}><X aria-hidden="true" /> Remove<span className="sr-only"> {name}</span></Button>
      </div>
      {children}
    </div>
  );
}

/** Adds one of the sources the project does not read from yet. */
function AddSource({ sources, onAdd }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm"><Plus aria-hidden="true" /> Add a source</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {sources.map((source) => (
          <DropdownMenuItem key={source.key} onSelect={() => onAdd(source.key)}><BrandIcon source={source.key} className="size-4" />{source.name}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Creates a project (starting with `initial`'s values, if any), or edits one when `project` is given. */
export default function ProjectForm({ project, clients, defaultClient, accounts = [], notesRoot = null, initial = null }) {
  const router = useRouter();
  const [values, setValues] = useState(() => ({
    client: project?.client_id ? String(project.client_id) : defaultClient || '',
    status: 'active',
    ...Object.fromEntries(fields.map((field) => [field, project?.[field] ?? (field === 'status' ? 'active' : '')])),
    repos: project?.repos || [],
    github_repos: project?.github_repos || [],
    clickup_targets: project?.clickup_targets || [],
    linear_targets: project?.linear_targets || [],
    jira_targets: project?.jira_targets || [],
    auto_pr: project?.auto_pr === true ? 'true' : project?.auto_pr === false ? 'false' : 'client',
    assigned_only: project?.assigned_only ?? true,
    // A new project can start with values (the Linear project it follows, from the Linear page).
    ...(!project && initial)
  }));
  // What "the client's setting" means right now, for the Pull requests choice.
  const clientAutoPr = project ? Boolean(project.client_auto_pr) : Boolean(clients?.find((client) => client.slug === values.client)?.auto_pr);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Sources added in this form that have nothing in them yet; the ones the project already reads from show without being added.
  const [addedSources, setAddedSources] = useState([]);
  const shownSources = taskSources.filter((source) => source.has(values) || addedSources.includes(source.key));
  const hiddenSources = taskSources.filter((source) => !shownSources.includes(source));
  const removeSource = (source) => {
    setValues((previous) => ({ ...previous, ...source.clear }));
    setAddedSources((previous) => previous.filter((key) => key !== source.key));
  };
  // What the chosen client is tied to (a Linear initiative, a ClickUp workspace): from the clients we were given, else asked for.
  const clientSlug = project?.client_slug || values.client;
  const [fetchedClient, setFetchedClient] = useState(null);
  const knownClient = clients?.find((client) => client.slug === clientSlug);
  useEffect(() => {
    if (knownClient || !clientSlug) return undefined;
    let live = true;
    apiFetch(`/clients/${encodeURIComponent(clientSlug)}`).then((found) => live && setFetchedClient(found)).catch(() => {});
    return () => { live = false; };
  }, [knownClient, clientSlug]);
  const initiative = (knownClient || fetchedClient)?.linear_initiative || null;
  const workspace = (knownClient || fetchedClient)?.clickup_workspace || null;
  const linearTie = initiative && {
    name: initiative.name || 'initiative',
    belongs: async () => {
      const { initiatives = [] } = await apiFetch('/accounts/linear/initiatives').catch(() => ({}));
      return new Set((initiatives.find((item) => item.id === initiative.id)?.project_ids || []).map((id) => `project:${id}`));
    }
  };
  const clickupTie = workspace && {
    name: workspace.name || 'workspace',
    belongs: async (locations) => new Set(locations.filter((item) => item.workspace === workspace.id).map((item) => `${item.kind}:${item.id}`))
  };
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));
  const pick = (field) => (value) => setValues((previous) => ({ ...previous, [field]: value }));

  async function submit(event) {
    event.preventDefault();
    if (!project && !values.client) { setError('Choose a client'); return; }
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(fields.map((field) => [field, values[field]]));
      const saved = project
        ? await apiFetch(`/projects/${project.id}`, { method: 'PATCH', body })
        : await apiFetch('/projects', { method: 'POST', body: { ...body, client: values.client } });
      toast.success(project ? 'Saved' : `Added ${saved.name}`);
      router.push(`/projects/${saved.id}`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Remove ${project.name} from pm? Its notes stay where they are.`)) return;
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'DELETE' });
      router.push('/projects');
      router.refresh();
    } catch (failure) {
      toast.error('Could not remove the project', { description: failure.message });
    }
  }

  return (
    <form onSubmit={submit} className="grid w-full max-w-3xl gap-6">
      <FormSection title="General" description="What the project is called and where it stands.">
        {!project ? (
          <div className="form-field">
            <span className="form-label">Client</span>
            <RichSelect aria-label="Client" value={values.client} onValueChange={pick('client')} placeholder="Choose…"
              options={clients.map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))} />
          </div>
        ) : null}
        <label className="form-field">
          <span className="form-label">Name</span>
          <Input value={values.name} onChange={set('name')} required />
        </label>
        <div className="form-field">
          <span className="form-label">Status</span>
          <RichSelect aria-label="Status" value={values.status} onValueChange={pick('status')}
            options={[
              { value: 'active', label: 'Active', icon: <ColorDot color="#22c55e" /> },
              { value: 'paused', label: 'Paused', icon: <ColorDot color="#f59e0b" /> },
              { value: 'done', label: 'Done', icon: <ColorDot color="#94a3b8" /> }
            ]} />
        </div>
        <label className="form-field form-field-wide">
          <span className="form-label">Description</span>
          <Textarea value={values.description} onChange={set('description')} rows={3} />
        </label>
      </FormSection>

      <FormSection title="Code and agents" description="Where agents work on this project, and how they start and finish.">
        <ReposField repos={values.repos} projectName={values.name} onChange={(repos) => setValues((previous) => ({ ...previous, repos }))} />
        <div className="form-field">
          <span className="form-label">Agent app</span>
          <RichSelect aria-label="Agent app" value={values.agent_app} onValueChange={pick('agent_app')}
            options={agentAppOptions({ value: '', label: 'Default (chosen in Settings)', icon: <Users /> })} />
          <span className="form-help">Where Start Agent runs. Claude Code and Codex start in a Rex tab.</span>
        </div>
        <div className="form-field">
          <span className="form-label">Pull requests</span>
          <RichSelect aria-label="Pull requests" value={values.auto_pr} onValueChange={pick('auto_pr')}
            options={[
              { value: 'client', label: `Client's setting (${clientAutoPr ? 'open one' : "don't open"})`, icon: <Users /> },
              { value: 'true', label: 'Open one when an agent finishes', icon: <GitPullRequest /> },
              { value: 'false', label: "Don't open one unless I ask", icon: <GitPullRequestClosed /> }
            ]} />
        </div>
        <label className="form-field form-field-wide">
          <span className="form-label">Standing instructions for agents</span>
          <Textarea value={values.instructions} onChange={set('instructions')} rows={3} placeholder="Run the tests before finishing. Use pnpm." />
          <span className="form-help">Added to every prompt for this project, after the client&apos;s own instructions.</span>
        </label>
        <details className="form-field-wide col-span-full rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">More agent options</summary>
          <div className="mt-3 grid grid-cols-1 gap-6 sm:grid-cols-2">
            <label className="form-field">
              <span className="form-label">Base branch</span>
              <Input value={values.base_branch} onChange={set('base_branch')} placeholder="origin's default" />
            </label>
            <span aria-hidden="true" className="hidden sm:block" />
            <label className="form-field">
              <span className="form-label">T3 Code provider</span>
              <Input value={values.agent_provider} onChange={set('agent_provider')} placeholder="T3's default" />
            </label>
            <label className="form-field">
              <span className="form-label">T3 Code model</span>
              <Input value={values.agent_model} onChange={set('agent_model')} placeholder="claude-opus-5-5" />
            </label>
            <span className="form-help sm:col-span-2">For T3 Code, which needs both: the provider instance id (see `t3 thread start --help`) and a model slug. Leave both empty to use T3&apos;s default.</span>
          </div>
        </details>
      </FormSection>

      <FormSection title="Task sources" description="The places this project reads its tasks from. Add a source to start reading from it.">
        {shownSources.map((source) => (
          <SourceGroup key={source.key} source={source.key} name={source.name} onRemove={() => removeSource(source)}>
            {source.key === 'github' ? (
              <>
                <GithubReposField projectName={values.name} repos={values.github_repos} onChange={(repos) => setValues((previous) => ({ ...previous, github_repos: repos }))} />
                <AccountSelect provider="github" label="GitHub" accounts={accounts} value={values.github_account_id} onChange={pick('github_account_id')} />
              </>
            ) : null}
            {source.key === 'clickup' ? (
              <>
                <TargetsField key={`clickup-${workspace?.id || 'none'}`} provider="clickup" tie={clickupTie} label="Lists, folders and spaces" placeholder="Search spaces, folders and lists, or paste a ClickUp URL"
                  help={`Pick from your connected ClickUp accounts, or paste a URL or id and press Add. A folder or space includes every list in it.${workspace ? ` Places in ${workspace.name || 'the client’s workspace'} are listed first.` : ' Tie the client to a ClickUp workspace (in its settings) to see its places first.'}`}
                  targets={values.clickup_targets} onChange={(targets) => setValues((previous) => ({ ...previous, clickup_targets: targets }))} />
                <AccountSelect provider="clickup" label="ClickUp" accounts={accounts} value={values.clickup_account_id} onChange={pick('clickup_account_id')} />
              </>
            ) : null}
            {source.key === 'linear' ? (
              <>
                <TargetsField key={`linear-${initiative?.id || 'none'}`} provider="linear" tie={linearTie} label="Teams and projects" placeholder="Search teams and projects, or paste a Linear URL"
                  help={`Pick from your connected Linear accounts, or type a team key (ENG) or paste a team or project URL and press Add.${initiative ? ` Projects in ${initiative.name || 'the client’s initiative'} are listed first.` : ' Tie the client to a Linear initiative (in its settings) to see its projects first.'}`}
                  targets={values.linear_targets} onChange={(targets) => setValues((previous) => ({ ...previous, linear_targets: targets }))} />
                <AccountSelect provider="linear" label="Linear" accounts={accounts} value={values.linear_account_id} onChange={pick('linear_account_id')} />
              </>
            ) : null}
            {source.key === 'jira' ? (
              <>
                <TargetsField provider="jira" label="Projects" placeholder="Search Jira projects, or type a key (WEB) or paste a link"
                  help="Pick from your connected Jira accounts, or type a project key or paste a link to the project or one of its issues and press Add."
                  targets={values.jira_targets} onChange={(targets) => setValues((previous) => ({ ...previous, jira_targets: targets }))} />
                <AccountSelect provider="jira" label="Jira" accounts={accounts} value={values.jira_account_id} onChange={pick('jira_account_id')} />
              </>
            ) : null}
          </SourceGroup>
        ))}
        {!shownSources.length ? <p className="form-field-wide col-span-full text-sm text-muted-foreground">No task sources yet: this project reads no tasks until you add one.</p> : null}
        {hiddenSources.length ? <div className="form-field-wide col-span-full"><AddSource sources={hiddenSources} onAdd={(key) => setAddedSources((previous) => [...previous, key])} /></div> : null}
        {shownSources.length ? (
          <fieldset className="form-field form-field-wide border-t border-border pt-4">
            <legend className="form-label mb-2">Which issues and tasks to pull</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="assigned_only" checked={values.assigned_only} onChange={() => setValues((previous) => ({ ...previous, assigned_only: true }))} />
              Only those assigned to me (the connected account reading the project)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="assigned_only" checked={!values.assigned_only} onChange={() => setValues((previous) => ({ ...previous, assigned_only: false }))} />
              All open issues and tasks
            </label>
            <span className="form-help">Applies to {shownSources.map((source) => source.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}.</span>
          </fieldset>
        ) : null}
      </FormSection>

      <FormSection title="Notes" description="Documents that belong to this project.">
        <div className="form-field form-field-wide">
          <label className="form-label" htmlFor="project-notes-file">Notes document or folder</label>
          <NotesPathField id="project-notes-file" value={values.notes_file} onChange={(path) => setValues((previous) => ({ ...previous, notes_file: path }))}
            notesRoot={notesRoot} who={values.name || 'this project'} placeholder="Left empty, the client's notes are used" />
          <span className="form-help">Relative to your notes folder{notesRoot ? ` (${notesRoot})` : ''}. Left empty, the project shows its client&apos;s notes.</span>
        </div>
      </FormSection>

      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : project ? 'Save' : 'Add project'}</Button>
        {project ? <Button type="button" variant="ghost" className="ml-auto text-danger" onClick={remove}>Remove project</Button> : null}
      </div>
    </form>
  );
}
