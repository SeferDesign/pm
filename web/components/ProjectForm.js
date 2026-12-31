'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { GitPullRequest, GitPullRequestClosed, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { formatDate, sourceLabels } from '../lib/format.js';
import { agentAppOptions, researchAppOptions } from './agentApps.js';
import ProjectMilestones from './ProjectMilestones.js';
import { ColorDot, RichSelect, Button, Input, Textarea } from '@seferdesign/ui';
import { TargetsField, GithubReposField, AccountSelect, ReposField, FormSection, taskSources, SourceGroup, AddSource } from './ProjectFormFields.js';

const fields = ['name', 'task_key', 'status', 'description', 'target_date', 'repos', 'base_branch', 'instructions', 'agent_provider', 'agent_model', 'agent_app', 'research_app', 'auto_pr', 'auto_merge', 'review_on_merge', 'finish_on_merge', 'ai_review', 'auto_fix', 'review_provider', 'review_model', 'github_repos', 'github_account_id', 'clickup_targets', 'clickup_account_id', 'linear_targets', 'linear_account_id', 'jira_targets', 'jira_account_id', 'bitbucket_repos', 'bitbucket_account_id', 'assigned_only'];



/** Creates a project, or edits one when `project` is given. */
export default function ProjectForm({ project, clients, defaultClient, accounts = [] }) {
  const router = useRouter();
  const [values, setValues] = useState(() => ({
    client: project?.client_id ? String(project.client_id) : defaultClient || '',
    status: 'active',
    ...Object.fromEntries(fields.map((field) => [field, project?.[field] ?? (field === 'status' ? 'active' : '')])),
    // The day pm itself holds; a date a source reports is only shown beneath the field.
    target_date: project?.own_target_date ?? '',
    repos: project?.repos || [],
    github_repos: project?.github_repos || [],
    clickup_targets: project?.clickup_targets || [],
    linear_targets: project?.linear_targets || [],
    jira_targets: project?.jira_targets || [],
    bitbucket_repos: project?.bitbucket_repos || [],
    auto_pr: project?.auto_pr === true ? 'true' : project?.auto_pr === false ? 'false' : 'client',
    auto_merge: project?.auto_merge ?? false,
    ai_review: project?.ai_review ?? false,
    auto_fix: project?.auto_fix ?? false,
    review_provider: project?.review_provider ?? '',
    review_model: project?.review_model ?? '',
    review_on_merge: project?.review_on_merge ?? false,
    finish_on_merge: project?.finish_on_merge ?? false,
    assigned_only: project?.assigned_only ?? true,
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
  // What the chosen client is tied to (a ClickUp workspace): from the clients we were given, else asked for.
  const clientSlug = project?.client_slug || values.client;
  const [fetchedClient, setFetchedClient] = useState(null);
  const knownClient = clients?.find((client) => client.slug === clientSlug);
  useEffect(() => {
    if (knownClient || !clientSlug) return undefined;
    let live = true;
    apiFetch(`/clients/${encodeURIComponent(clientSlug)}`).then((found) => live && setFetchedClient(found)).catch(() => {});
    return () => { live = false; };
  }, [knownClient, clientSlug]);
  const workspace = (knownClient || fetchedClient)?.clickup_workspace || null;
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
              { value: 'active', label: 'Active', icon: <ColorDot color="var(--status-active)" /> },
              { value: 'paused', label: 'Paused', icon: <ColorDot color="var(--status-paused)" /> },
              { value: 'done', label: 'Done', icon: <ColorDot color="var(--status-done)" /> }
            ]} />
        </div>
        <label className="form-field form-field-wide">
          <span className="form-label">Description</span>
          <Textarea value={values.description} onChange={set('description')} rows={3} />
        </label>
        <label className="form-field">
          <span className="form-label">Task key</span>
          <Input value={values.task_key} onChange={(event) => setValues((previous) => ({ ...previous, task_key: event.target.value.toUpperCase() }))} maxLength={10} placeholder="Chosen from the name" className="w-44" />
          <span className="form-help">Prefix for pm task ids (SDC-12). Shared keys share numbering.</span>
        </label>
      </FormSection>

      <FormSection title="Timeline" description="Due date and milestones, shown on the project and client pages.">
        <label className="form-field">
          <span className="form-label">Target date</span>
          <div className="flex items-center gap-2">
            <Input type="date" value={values.target_date} onChange={set('target_date')} className="w-44" />
            {values.target_date ? <Button type="button" variant="ghost" size="sm" onClick={() => setValues((previous) => ({ ...previous, target_date: '' }))}>Clear</Button> : null}
          </div>
          {project && !values.target_date && project.target_date && project.target_date_source !== 'pm' ? (
            <span className="form-help">{sourceLabels[project.target_date_source] || project.target_date_source} says {formatDate(project.target_date)}, which is used until you set a date here.</span>
          ) : <span className="form-help">Optional. Overrides Linear’s date.</span>}
        </label>
        <span aria-hidden="true" className="hidden sm:block" />
        {project ? <ProjectMilestones project={project} /> : (
          <p className="form-field-wide col-span-full text-sm text-muted-foreground">Milestones can be added once the project is saved.</p>
        )}
      </FormSection>

      <FormSection title="Code and agents">
        <ReposField repos={values.repos} projectName={values.name} onChange={(repos) => setValues((previous) => ({ ...previous, repos }))} />
        <div className="form-field">
          <span className="form-label">Coding agent app</span>
          <RichSelect aria-label="Coding agent app" value={values.agent_app} onValueChange={pick('agent_app')}
            options={agentAppOptions({ value: '', label: 'Default (chosen in Settings)', icon: <Users /> })} />
          <span className="form-help">Where Start Agent runs.</span>
        </div>
        <div className="form-field">
          <span className="form-label">Research agent app</span>
          <RichSelect aria-label="Research agent app" value={values.research_app} onValueChange={pick('research_app')}
            options={researchAppOptions({ value: '', label: 'Default (chosen in Settings)', icon: <Users /> })} />
          <span className="form-help">Where Research with AI runs.</span>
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
          <span className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(values.auto_merge)} onChange={(event) => setValues((previous) => ({ ...previous, auto_merge: event.target.checked, ...(event.target.checked && { ai_review: false }) }))} />
            Merge when an agent finishes
          </span>
          <span className="form-help">Agents merge once checks pass, or straight to the default branch without a pull request. Can be changed per new task.</span>
        </label>
        <label className="form-field form-field-wide">
          <span className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(values.ai_review)} onChange={(event) => setValues((previous) => ({ ...previous, ai_review: event.target.checked, ...(event.target.checked && { auto_merge: false }) }))} />
            AI review
          </span>
          <span className="form-help">A second agent reviews each pull request. You merge.</span>
        </label>
        <label className="form-field form-field-wide">
          <span className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(values.auto_fix)} onChange={(event) => setValues((previous) => ({ ...previous, auto_fix: event.target.checked }))} />
            Send failing checks and review findings to the agent
          </span>
          <span className="form-help">Up to 2 rounds each per pull request.</span>
        </label>
        <label className="form-field form-field-wide">
          <span className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(values.review_on_merge) && !values.finish_on_merge} disabled={!values.auto_merge || Boolean(values.finish_on_merge)}
              onChange={(event) => setValues((previous) => ({ ...previous, review_on_merge: event.target.checked }))} />
            Move to In Review when the pull request is merged
          </span>
          <span className="form-help">For merge-when-done tasks. Not applied to GitHub issues.</span>
        </label>
        <label className="form-field form-field-wide">
          <span className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(values.finish_on_merge)} disabled={!values.auto_merge}
              onChange={(event) => setValues((previous) => ({ ...previous, finish_on_merge: event.target.checked }))} />
            Mark the task done when the pull request is merged
          </span>
          <span className="form-help">For merge-when-done tasks. Marks it done at its source instead of In Review. It stays on Needs Me under <em>Merged, to wrap up</em> until wrapped up.</span>
        </label>
        <label className="form-field form-field-wide">
          <span className="form-label">Standing instructions for agents</span>
          <Textarea value={values.instructions} onChange={set('instructions')} rows={3} placeholder="Run the tests before finishing. Use pnpm." />
          <span className="form-help">Added to every agent prompt, after the client’s.</span>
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
            <span className="form-help sm:col-span-2">T3 Code only. Set both (see `t3 thread start --help`) or neither.</span>
            {values.ai_review ? (
              <>
                <label className="form-field">
                  <span className="form-label">Review with provider</span>
                  <Input value={values.review_provider} onChange={set('review_provider')} placeholder="T3's default" />
                </label>
                <label className="form-field">
                  <span className="form-label">Review with model</span>
                  <Input value={values.review_model} onChange={set('review_model')} placeholder="T3's default" />
                </label>
              </>
            ) : null}
          </div>
        </details>
      </FormSection>

      <FormSection title="Task sources">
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
                  help={`Pick one, or paste a URL or id and press Add. Folders and spaces include all lists.${workspace ? ` Places in ${workspace.name || 'the client’s workspace'} are listed first.` : ' Set the client’s ClickUp workspace to list its places first.'}`}
                  targets={values.clickup_targets} onChange={(targets) => setValues((previous) => ({ ...previous, clickup_targets: targets }))} />
                <AccountSelect provider="clickup" label="ClickUp" accounts={accounts} value={values.clickup_account_id} onChange={pick('clickup_account_id')} />
              </>
            ) : null}
            {source.key === 'linear' ? (
              <>
                <TargetsField provider="linear" label="Teams and projects" placeholder="Search teams and projects, or paste a Linear URL"
                  help="Pick one, or type a team key (ENG) or paste a URL and press Add."
                  targets={values.linear_targets} onChange={(targets) => setValues((previous) => ({ ...previous, linear_targets: targets }))} />
                <AccountSelect provider="linear" label="Linear" accounts={accounts} value={values.linear_account_id} onChange={pick('linear_account_id')} />
              </>
            ) : null}
            {source.key === 'jira' ? (
              <>
                <TargetsField provider="jira" label="Projects" placeholder="Search Jira projects, or type a key (WEB) or paste a link"
                  help="Pick one, or type a project key or paste a link and press Add."
                  targets={values.jira_targets} onChange={(targets) => setValues((previous) => ({ ...previous, jira_targets: targets }))} />
                <AccountSelect provider="jira" label="Jira" accounts={accounts} value={values.jira_account_id} onChange={pick('jira_account_id')} />
              </>
            ) : null}
            {source.key === 'bitbucket' ? (
              <>
                <GithubReposField provider="bitbucket" repos={values.bitbucket_repos} onChange={(repos) => setValues((previous) => ({ ...previous, bitbucket_repos: repos }))} />
                <AccountSelect provider="bitbucket" label="Bitbucket" accounts={accounts} value={values.bitbucket_account_id} onChange={pick('bitbucket_account_id')} />
              </>
            ) : null}
          </SourceGroup>
        ))}
        {!shownSources.length ? <p className="form-field-wide col-span-full text-sm text-muted-foreground">No task sources yet. Add one.</p> : null}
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

      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : project ? 'Save' : 'Add project'}</Button>
      </div>
    </form>
  );
}
