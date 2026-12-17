'use client';

// The pieces of the project form: the ClickUp and Linear targets, the GitHub repositories, the folders, and the source groups.

import { useState } from 'react';
import { FolderOpen, Lock, Plus, X } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { targetLabel } from '../lib/format.js';
import { pickPath } from '../lib/pick.js';
import BrandIcon from './BrandIcon.js';
import Combobox from './Combobox.js';
import NewRepoDialog from './NewGithubRepo.js';
import RichSelect from './RichSelect.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { Input } from './ui/input.js';

export const kindLabels = { list: 'List', folder: 'Folder', space: 'Space', team: 'Team', project: 'Project' };

/**
 * The ClickUp lists, folders and spaces, or Linear teams and projects, a project follows: picked from what the connected
 * accounts can see, or typed (the API checks typed ones when the form is saved).
 */
export function TargetsField({ provider, label, placeholder, help, targets, onChange, tie = null }) {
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

/**
 * The repositories a project follows at GitHub or Bitbucket: picked from what the connected accounts can see, or typed as
 * owner/name (workspace/repo at Bitbucket). Only GitHub can make a new one from here.
 */
export function GithubReposField({ repos, onChange, projectName, provider = 'github' }) {
  const bitbucket = provider === 'bitbucket';
  const [draft, setDraft] = useState('');
  const has = (name) => repos.some((repo) => repo.toLowerCase() === name.toLowerCase());
  const add = (name) => {
    const value = name.trim();
    if (value && !has(value)) onChange([...repos, value]);
    setDraft('');
  };
  return (
    <div className="form-field form-field-wide">
      <label className="form-label" htmlFor={`project-${provider}-repo`}>Repositories</label>
      {repos.length ? (
        <ul className="flex flex-wrap gap-2">
          {repos.map((repo, index) => (
            <li key={repo} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1 text-sm">
              <BrandIcon source={provider} className="size-3.5" />{repo}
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
            id={`project-${provider}-repo`}
            value={draft}
            onValueChange={setDraft}
            placeholder={bitbucket ? 'Search your repositories, or workspace/repo' : 'Search your repositories, or owner/name'}
            load={async (refresh) => {
              const { repos: found, problems } = await apiFetch(`/accounts/${provider}/repos${refresh ? '?refresh=true' : ''}`);
              return { items: found, problems };
            }}
            matches={(repo, query) => !has(repo.full_name) && (!query || repo.full_name.toLowerCase().includes(query))}
            itemKey={(repo) => repo.full_name}
            renderItem={(repo) => (
              <div className="flex min-w-0 items-center gap-2">
                <BrandIcon source={provider} className="size-3.5" />
                <span className="truncate">{repo.full_name}</span>
                {repo.private ? <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" /> : null}
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{repo.account}</span>
              </div>
            )}
            onSelect={(repo) => add(repo.full_name)}
          />
        </div>
        <Button type="button" variant="outline" onClick={() => add(draft)} disabled={!draft.trim()}>Add</Button>
        {bitbucket ? null : <NewRepoDialog projectName={projectName} onCreated={add} />}
      </div>
      <span className="form-help">
        {bitbucket
          ? 'Pick one, or type workspace/repo or paste a link and press Add. pm follows the open pull requests and issues of each (a repository with its issue tracker off just has pull requests).'
          : 'Pick one, type owner/name and press Add, or make a new one. A project that combines several repositories follows the issues and pull requests of each.'}
      </span>
    </div>
  );
}

/** Which connected account reads the repository or list: one in particular, or any that can see it. */
export function AccountSelect({ provider, label, accounts, value, onChange }) {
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
export function PathField({ id, value, onChange, placeholder, onChoose, chooseLabel = 'Choose…', label }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Input id={id} value={value} onChange={onChange} placeholder={placeholder} aria-label={label} className="min-w-40 flex-1 font-mono text-xs" />
      <Button type="button" variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { await onChoose(); } finally { setBusy(false); } }}>
        <FolderOpen aria-hidden="true" /> {busy ? 'Waiting…' : chooseLabel}
      </Button>
    </div>
  );
}

/** The folders on the Mac a project's agents work in: one is the usual case, and a project that combines repos has several. */
export function ReposField({ repos, onChange, projectName }) {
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
      <span className="form-help">The folders on your Mac. Needed to start agents, open a terminal and the editor. With more than one, starting work asks which folder; the first is listed first.</span>
    </div>
  );
}

/** One titled card of the form, with a line saying what its fields are for. */
export function FormSection({ title, description, children }) {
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
export const taskSources = [
  { key: 'github', name: 'GitHub', has: (values) => values.github_repos.length > 0 || Boolean(values.github_account_id), clear: { github_repos: [], github_account_id: '' } },
  { key: 'clickup', name: 'ClickUp', has: (values) => values.clickup_targets.length > 0 || Boolean(values.clickup_account_id), clear: { clickup_targets: [], clickup_account_id: '' } },
  { key: 'linear', name: 'Linear', has: (values) => values.linear_targets.length > 0 || Boolean(values.linear_account_id), clear: { linear_targets: [], linear_account_id: '' } },
  { key: 'jira', name: 'Jira', has: (values) => values.jira_targets.length > 0 || Boolean(values.jira_account_id), clear: { jira_targets: [], jira_account_id: '' } },
  { key: 'bitbucket', name: 'Bitbucket', has: (values) => values.bitbucket_repos.length > 0 || Boolean(values.bitbucket_account_id), clear: { bitbucket_repos: [], bitbucket_account_id: '' } }
];

/** What a project reads from one source, under the source's own logo: its places and the account that reads them. */
export function SourceGroup({ source, name, onRemove, children }) {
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
export function AddSource({ sources, onAdd }) {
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
