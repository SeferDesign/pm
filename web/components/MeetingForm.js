'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../lib/client-api.js';
import { dayWord, today } from '../lib/format.js';
import { addDays } from '../lib/schedule.js';
import { useClock } from './LocaleProvider.js';
import { guestNames } from '../lib/meeting-events.js';
import { previousPath } from '../lib/history.js';
import { ColorDot, RichSelect, Button, Input } from '@seferdesign/ui';

const wholeClient = 'client';
const lastClient = 'pm.meeting.client';

/** The client of the page you came from, else the one you last started a note for. */
function startingClient(projects) {
  const path = previousPath(window.location.pathname) || '';
  const project = path.match(/^\/projects\/(\d+)$/)?.[1];
  try {
    return path.match(/^\/clients\/([^/]+)$/)?.[1] ?? projects.find((item) => String(item.id) === project)?.client_slug ?? window.localStorage.getItem(lastClient);
  } catch {
    return null;
  }
}

/** Today's and tomorrow's meetings with other people; one fills the form. */
function Upcoming({ onPick }) {
  const [events, setEvents] = useState([]);
  const clock = useClock();
  useEffect(() => {
    let live = true;
    const from = today();
    apiFetch(`/calendar/events?from=${from}&to=${addDays(from, 1)}`)
      .then((found) => {
        if (!live) return;
        setEvents(found.events.filter((event) => !event.all_day && event.attendees?.length).flatMap((event) => {
          const day = event.days.find((item) => item >= from);
          return day ? [{ event, day }] : [];
        }));
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  if (!events.length) return null;
  return (
    <section className="grid max-w-2xl gap-1.5" aria-label="Meetings">
      <h2 className="text-sm font-medium text-muted-foreground">Meetings</h2>
      <ul className="grid gap-1 text-sm">
        {events.map(({ event, day }) => (
          <li key={`${event.key}-${day}`}>
            <button type="button" onClick={() => onPick(event, day)} className="flex w-full gap-3 rounded-md border border-border px-3 py-1.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <span className="min-w-0 flex-1 truncate">{event.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{dayWord(day)} {clock(event.start_local)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** That client's past guests who match what is being typed, to add with their address. */
function Suggestions({ client, value, onChange }) {
  const [known, setKnown] = useState([]);
  useEffect(() => {
    let live = true;
    setKnown([]);
    if (client) apiFetch(`/calendar/attendees?client=${encodeURIComponent(client)}`).then((found) => live && setKnown(found.attendees)).catch(() => {});
    return () => { live = false; };
  }, [client]);
  const parts = value.split(',');
  const typing = parts.pop().trim().toLowerCase();
  const taken = parts.join(',').toLowerCase();
  if (!typing) return null;
  const matches = known.filter((guest) => `${guest.name || ''} ${guest.email || ''}`.toLowerCase().includes(typing) && !taken.includes(String(guest.email || guest.name).toLowerCase())).slice(0, 5);
  const written = (guest) => (guest.name && guest.email ? `${guest.name} <${guest.email}>` : guest.name || guest.email);
  return matches.length ? (
    <div className="flex flex-wrap gap-1.5">
      {matches.map((guest) => (
        <Button key={guest.email || guest.name} type="button" variant="outline" size="sm" title={guest.email || undefined}
          onClick={() => onChange([...parts.map((part) => part.trim()).filter(Boolean), written(guest), ''].join(', '))}>{guest.name || guest.email}</Button>
      ))}
    </div>
  ) : null;
}

/**
 * The Meeting workflow: a client and (optionally) one of its projects, then a note for the meeting, tied to them and
 * opened. `projects` are the active ones; a project that is done is not offered. `initial` fills it in when it is started from a
 * calendar event: the client and project pm thinks it is for (and why), the title, the day and who was invited.
 */
export default function MeetingForm({ clients, projects, initial = {} }) {
  const router = useRouter();
  const known = clients.some((item) => item.slug === initial.client);
  const [clientSlug, setClientSlug] = useState(known ? initial.client : '');
  const [projectId, setProjectId] = useState(known && projects.some((item) => String(item.id) === initial.project && item.client_slug === initial.client) ? initial.project : wholeClient);
  const [title, setTitle] = useState(initial.title || '');
  const [date, setDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(initial.date || '') ? initial.date : today());
  const [attendees, setAttendees] = useState(initial.attendees || '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const form = useRef(null);
  const [focus, setFocus] = useState(false);

  // Start on the client you came from or used last, with Return ready to start the note; with none, on Client.
  useEffect(() => {
    if (!known) {
      const slug = startingClient(projects);
      if (clients.some((item) => item.slug === slug)) setClientSlug(slug);
    }
    setFocus(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (focus) form.current.querySelector(clientSlug ? 'button[type="submit"]' : '[role="combobox"]')?.focus();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  function fill(event, day) {
    const slug = clients.some((item) => item.slug === event.place?.client) ? event.place.client : '';
    if (slug) {
      setClientSlug(slug);
      setProjectId(projects.some((item) => item.id === event.place.project && item.client_slug === slug) ? String(event.place.project) : wholeClient);
    }
    setTitle(String(event.title || '').slice(0, 80));
    setDate(day);
    setAttendees(guestNames(event).join(', '));
  }

  const color = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const options = useMemo(() => projects.filter((item) => item.client_slug === clientSlug && item.status !== 'done'), [projects, clientSlug]);

  async function start(event) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const note = await apiFetch('/workflows/meeting', { method: 'POST', body: {
        client: clientSlug, date, ...(projectId !== wholeClient && { project: Number(projectId) }), ...(title.trim() && { title: title.trim() }),
        ...(attendees.trim() && { attendees: attendees.split(',').map((name) => name.trim()).filter(Boolean) })
      } });
      try { window.localStorage.setItem(lastClient, clientSlug); } catch { /* nothing is remembered */ }
      router.push(`/notes/${note.id}`);
    } catch (failure) {
      setProblem(failure.message);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
    <form ref={form} className="grid max-w-2xl gap-4" onSubmit={start}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1 text-sm">
          <span className="form-label" title={initial.why && known && clientSlug === initial.client ? initial.why : undefined}>Client</span>
          <RichSelect aria-label="Client" value={clientSlug} onValueChange={(slug) => { setClientSlug(slug); setProjectId(wholeClient); }} placeholder="Choose a client…"
            options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
        </div>
        <div className="grid gap-1 text-sm">
          <span className="form-label">Project</span>
          <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} disabled={!clientSlug}
            options={[{ value: wholeClient, label: 'The client in general', icon: <ColorDot color={color[clientSlug]} /> },
              ...options.map((item) => ({ value: String(item.id), label: item.name, icon: <ColorDot color={color[clientSlug]} /> }))]} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="form-label">Date</span>
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="form-label">Title</span>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} />
        </label>
      </div>
      <label className="grid gap-1 text-sm">
        <span className="form-label">Attendees</span>
        <Input value={attendees} onChange={(event) => setAttendees(event.target.value)} maxLength={1000} title="Separate names with commas" />
      </label>
      <Suggestions client={clientSlug} value={attendees} onChange={setAttendees} />
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
      <div><Button type="submit" disabled={busy || !clientSlug || !date}>{busy ? 'Starting…' : 'Start note'}</Button></div>
    </form>
    <Upcoming onPick={fill} />
    </div>
  );
}
