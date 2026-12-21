'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { RichSelect } from '@seferdesign/ui';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

const ownerKey = (owner) => `${owner.account_id ?? ''}:${owner.login}`;
const namePattern = /^[A-Za-z0-9._-]{1,100}$/;
const validName = (name) => namePattern.test(name) && name !== '.' && name !== '..' && !/\.git$/i.test(name);
const nameFor = (text) => String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

/**
 * A GitHub repository to make: who owns it (your own account, or an organization), its name, and whether it is private (it is,
 * unless you say otherwise). The name follows `projectName` until you type one. `wanted` is when the owners are worth loading:
 * the section is switched on, or the dialog is open. `payload` is what the API takes, or null while something is missing.
 */
export function useNewRepo(projectName, wanted) {
  const [owners, setOwners] = useState(null);
  const [problem, setProblem] = useState(null);
  const [owner, setOwner] = useState('');
  const [typed, setTyped] = useState(null);
  const [isPrivate, setPrivate] = useState(true);

  useEffect(() => {
    if (!wanted || owners) return undefined;
    let live = true;
    apiFetch('/accounts/github/owners').then((found) => {
      if (!live) return;
      setOwners(found.owners);
      if (!found.owners.length) setProblem(found.problems?.[0] || 'No GitHub account is connected. Connect one under Accounts first.');
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [wanted, owners]);

  // Your own account is first, and the usual choice.
  useEffect(() => {
    if (owners?.length && !owners.some((item) => ownerKey(item) === owner)) setOwner(ownerKey(owners[0]));
  }, [owners, owner]);

  const name = typed ?? nameFor(projectName);
  const chosen = owners?.find((item) => ownerKey(item) === owner) || null;
  const payload = useMemo(() => (chosen && validName(name)
    ? { name, owner: chosen.login, private: isPrivate, ...(chosen.account_id && { account: chosen.account_id }) }
    : null), [chosen, name, isPrivate]);
  return { owners, problem, owner, setOwner, name, setName: setTyped, isPrivate, setPrivate, chosen, payload };
}

/** The fields for a repository to make; `repo` is what `useNewRepo` returned. */
export function NewRepoFields({ repo }) {
  const { owners, problem, owner, setOwner, name, setName, isPrivate, setPrivate } = repo;
  const clash = name && !validName(name);
  return (
    <div className="space-y-4">
      {problem ? <p className="form-error text-sm text-danger">{problem}</p> : null}
      <div className="form-field form-field-wide">
        <span className="form-label">Owner</span>
        <RichSelect aria-label="Repository owner" value={owner} onValueChange={setOwner} disabled={!owners} placeholder={owners ? 'Choose…' : 'Loading…'}
          options={(owners || []).map((item) => ({
            value: ownerKey(item), label: item.login, description: item.kind === 'org' ? 'Organization' : 'Personal account',
            icon: item.avatar_url ? <img src={item.avatar_url} alt="" className="size-4 shrink-0 rounded-full" /> : <BrandIcon source="github" />
          }))} />
      </div>
      <label className="form-field form-field-wide">
        <span className="form-label">Repository name</span>
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="website-redesign" className="font-mono text-sm" aria-invalid={clash || undefined} />
        <span className={clash ? 'form-error text-sm text-danger' : 'form-help'}>
          {clash ? 'Use letters, numbers, dots, hyphens and underscores.' : 'The repository starts empty.'}
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isPrivate} onChange={(event) => setPrivate(event.target.checked)} />
        Private
      </label>
      {!isPrivate ? <p className="form-help">Anyone on the internet will be able to see a public repository.</p> : null}
    </div>
  );
}

/** "Also make a GitHub repository" with its fields, for onboarding. Off by default. */
export function NewRepoSection({ repo, on, onChange, connected }) {
  return (
    <fieldset className="form-field form-field-wide">
      <legend className="sr-only">GitHub repository</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} />
        <BrandIcon source="github" className="size-3.5" />
        Make a GitHub repository for it
      </label>
      <span className="form-help">The project follows the repository as soon as it is made.</span>
      {on && !connected ? <span className="form-error text-sm text-danger">No GitHub account is connected. Connect one under Accounts first.</span> : null}
      {on && connected ? <div className="mt-2 rounded-md border border-border p-3"><NewRepoFields repo={repo} /></div> : null}
    </fieldset>
  );
}

/**
 * Makes a GitHub repository (POST /github/repos) and hands its full name to `onCreated`, so a project form can follow it.
 * The name starts as the project's.
 */
export default function NewRepoDialog({ projectName = '', onCreated }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const repo = useNewRepo(projectName, open);

  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setError(null);
    try {
      const made = await apiFetch('/github/repos', { method: 'POST', body: repo.payload });
      toast.success(made.repo.full_name, { description: made.message });
      onCreated(made.repo.full_name);
      setOpen(false);
      repo.setName(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}><Plus aria-hidden="true" /> New repository</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle>New GitHub repository</DialogTitle>
          <DialogDescription>Makes an empty repository at GitHub and adds it to this project. Save the project to keep it.</DialogDescription>
          <form onSubmit={submit} className="space-y-4">
            <NewRepoFields repo={repo} />
            {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !repo.payload}>{busy ? 'Making…' : 'Make repository'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
