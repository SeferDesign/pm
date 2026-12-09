'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import RichSelect from './RichSelect.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

const teamKey = (team) => `${team.account_id ?? ''}:${team.id}`;

/**
 * Sets up a client: its name, whether the work is managed internally (in Linear) or externally, and optionally a first
 * project. Internal makes the client's Linear initiative, and the project in it (in the team you pick), before pm's own
 * client and project, which are tied to them.
 */
export default function OnboardingForm({ linearConnected }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: '', management: 'internal', project_name: '' });
  const [teams, setTeams] = useState(null);
  const [team, setTeam] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const internal = values.management === 'internal';
  const needsTeam = internal && Boolean(values.project_name.trim());
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));

  useEffect(() => {
    if (!needsTeam || teams) return undefined;
    let live = true;
    apiFetch('/accounts/linear/locations').then((found) => {
      if (!live) return;
      const list = found.locations.filter((location) => location.kind === 'team');
      setTeams(list);
      if (list.length === 1) setTeam(teamKey(list[0]));
      if (!list.length && found.problems?.length) setError(found.problems[0]);
    }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [needsTeam, teams]);

  const chosen = useMemo(() => teams?.find((item) => teamKey(item) === team) || null, [teams, team]);
  const accounts = new Set((teams || []).map((item) => item.account)).size;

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
      const made = await apiFetch('/onboarding', { method: 'POST', body });
      toast.success(made.client.name, { description: made.message });
      router.push(made.project ? `/projects/${made.project.id}` : `/clients/${made.client.slug}`);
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
      {needsTeam ? (
        <div className="form-field form-field-wide">
          <span className="form-label">Linear team</span>
          <RichSelect aria-label="Linear team" value={team} onValueChange={setTeam} disabled={!teams} placeholder={teams ? 'Choose…' : 'Loading…'}
            options={(teams || []).map((item) => ({
              value: teamKey(item), label: item.name, description: `${item.id}${accounts > 1 ? ` · ${item.account}` : ''}`, icon: <BrandIcon source="linear" title="Linear" />
            }))} />
          <span className="form-help">The Linear team the new project belongs to.</span>
        </div>
      ) : null}
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy || (internal && !linearConnected)}>{busy ? 'Setting up…' : 'Onboard client'}</Button>
      </div>
    </form>
  );
}
