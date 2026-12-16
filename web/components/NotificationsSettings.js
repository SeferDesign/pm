'use client';

import { useEffect, useState } from 'react';
import { BellOff, BellRing, Eye, Laptop, Mail, Send, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { clientColor } from '../lib/format.js';
import {
  ago, applyProjectSkips, browserChangeEvent, browserStorageKey, channelLabels, newestId, readBrowserSetting, sectionCount, setupProblem, testLines, toggleSkip, wantsPush
} from '../lib/notifications.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';

const channelIcons = { neither: <BellOff />, push: <Smartphone />, email: <Mail />, both: <BellRing /> };

function Toggle({ checked, onChange, label, description, disabled = false, children }) {
  return (
    <label className="flex items-start gap-3 py-1.5">
      <input type="checkbox" className="mt-1 size-4 shrink-0" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {description ? <span className="block text-sm text-muted-foreground">{description}</span> : null}
        {children}
      </span>
    </label>
  );
}

function TimeField({ label, value, onChange, disabled }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
      {label}
      <Input type="time" className="w-36" value={value} disabled={disabled} onChange={(event) => event.target.value && onChange(event.target.value)} />
    </label>
  );
}

function DigestView({ digest }) {
  if (digest.empty) return <p className="text-sm text-muted-foreground">Nothing planned, overdue or waiting on you right now, so no digest would be sent.</p>;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 text-sm">
      <p className="font-medium">{digest.title}</p>
      {digest.sections.map((section) => (
        <div key={section.key}>
          <p className="font-medium">{section.title} <span className="text-muted-foreground">({sectionCount(section)})</span></p>
          <ul className="mt-1 grid gap-0.5">
            {section.items.map((item, index) => (
              <li key={`${item.title}-${index}`} className="text-muted-foreground">
                <span className="text-foreground">{item.title}</span>{item.detail ? ` · ${item.detail}` : ''}
              </li>
            ))}
            {section.more ? <li className="text-muted-foreground">and {section.more} more</li> : null}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Per project: which kinds of notification to skip for it. A project added here shows its row even before anything is ticked. */
function ProjectSkips({ settings, projects, onChange }) {
  const [added, setAdded] = useState([]);
  const skips = settings.project_skips || {};
  const ids = [...new Set([...Object.keys(skips), ...added])];
  const byId = new Map(projects.map((project) => [String(project.id), project]));
  const types = settings.project_event_types || [];
  const options = projects.filter((project) => !ids.includes(String(project.id))).map((project) => ({
    value: String(project.id), label: project.name, description: project.client_name, icon: <ColorDot color={clientColor({ client_color: project.client_color })} />
  }));
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <span className="form-label">Skip for a project</span>
      <p className="text-sm text-muted-foreground">Turn off some kinds of notification for one project (mentions on a noisy repository, say) and keep hearing about the rest.</p>
      {ids.map((id) => {
        const project = byId.get(id);
        const skipped = skips[id] || [];
        const name = project ? project.name : `Project ${id}`;
        return (
          <div key={id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 rounded-md border p-3" role="group" aria-label={`Skip for ${name}`}>
            <div className="flex min-w-0 items-center gap-2">
              <ColorDot color={clientColor({ client_color: project?.client_color })} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}{project?.client_name ? <span className="font-normal text-muted-foreground"> · {project.client_name}</span> : null}</span>
              <Button type="button" variant="ghost" size="icon" aria-label={`Stop skipping anything for ${name}`}
                onClick={() => { setAdded(added.filter((other) => other !== id)); if (skipped.length) onChange({ [id]: [] }); }}>
                <X />
              </Button>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {types.map((type) => (
                <label key={type.key} className="flex items-center gap-2 text-sm" title={type.description}>
                  <input type="checkbox" className="size-4" checked={skipped.includes(type.key)}
                    onChange={(event) => onChange({ [id]: toggleSkip(skipped, type.key, event.target.checked) })} />
                  {type.label}
                </label>
              ))}
            </div>
          </div>
        );
      })}
      {!ids.length ? <p className="text-sm text-muted-foreground">Nothing is skipped for any project.</p> : null}
      {options.length ? (
        <RichSelect className="w-full sm:w-72" aria-label="Add a project to skip notifications for" value="" placeholder="Add a project…" options={options}
          onValueChange={(id) => setAdded([...added, id])} />
      ) : null}
    </div>
  );
}

export default function NotificationsSettings({ initial, initialInbox, projects = [] }) {
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [digest, setDigest] = useState(null);
  const [digestBusy, setDigestBusy] = useState('');
  const [inbox, setInbox] = useState(initialInbox);
  const [browser, setBrowser] = useState({ enabled: false, lastId: 0 });
  const [permission, setPermission] = useState('default');
  const none = settings.channel === 'neither';
  const problems = setupProblem(settings);

  // Looking at the list is seeing it: say so once it has been shown (it keeps its marks until the page is left).
  useEffect(() => {
    if (!initialInbox.unseen) return undefined;
    const timer = setTimeout(() => apiFetch('/notifications/seen', { method: 'POST' }).catch(() => {}), 1500);
    return () => clearTimeout(timer);
  }, [initialInbox.unseen]);

  useEffect(() => {
    setBrowser(readBrowserSetting(window.localStorage.getItem(browserStorageKey)));
    setPermission('Notification' in window ? window.Notification.permission : 'unsupported');
  }, []);

  async function save(changes) {
    const before = settings;
    setSettings({ ...settings, ...changes, events: { ...settings.events, ...changes.events }, project_skips: applyProjectSkips(settings.project_skips, changes.project_skips) });
    setSaving(true);
    try {
      setSettings(await apiFetch('/notifications/settings', { method: 'PATCH', body: changes }));
    } catch (error) {
      setSettings(before);
      toast.error('Could not save', { description: error.message });
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setResult(null);
    try {
      setResult(await apiFetch('/notifications/test', { method: 'POST' }));
      setInbox(await apiFetch('/notifications?limit=20'));
    } catch (error) {
      toast.error('Could not send a test', { description: error.message });
    } finally {
      setTesting(false);
    }
  }

  async function digestAction(kind) {
    setDigestBusy(kind);
    try {
      const made = await apiFetch('/notifications/digest', { method: kind === 'send' ? 'POST' : 'GET' });
      setDigest(made);
      if (kind === 'send') toast.success(made.empty ? 'Nothing to send' : 'Digest sent', { description: made.empty ? 'There is nothing in it today.' : 'It arrives on the channels you chose.' });
    } catch (error) {
      toast.error('Could not make the digest', { description: error.message });
    } finally {
      setDigestBusy('');
    }
  }

  async function chooseBrowser(enabled) {
    if (enabled && !('Notification' in window)) {
      toast.error('This browser cannot show notifications');
      return;
    }
    if (enabled && window.Notification.permission !== 'granted') {
      const answer = await window.Notification.requestPermission();
      setPermission(answer);
      if (answer !== 'granted') {
        toast.error('The browser did not allow notifications', { description: 'Allow them for this site in the browser, then try again.' });
        return;
      }
    }
    // Starting now: what is already in the list is not shown again.
    let lastId = browser.lastId;
    if (enabled) {
      try {
        lastId = (await apiFetch('/notifications?limit=1')).latest_id;
      } catch {
        lastId = newestId(inbox.notifications, lastId);
      }
    }
    const next = { enabled, lastId };
    window.localStorage.setItem(browserStorageKey, JSON.stringify(next));
    window.dispatchEvent(new Event(browserChangeEvent));
    setBrowser(next);
  }

  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] w-full max-w-4xl gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Notifications</CardTitle>
          <CardDescription>pm tells you when something needs you. These choices are yours alone; nothing is sent until you pick a way to hear.</CardDescription>
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
            <span className="form-label">How should pm tell you?</span>
            <RichSelect className="w-full sm:w-72" aria-label="Notification channel" value={settings.channel}
              options={settings.channels.map((channel) => ({ value: channel, label: channelLabels[channel]?.label || channel, description: channelLabels[channel]?.description, icon: channelIcons[channel] }))}
              onValueChange={(channel) => save({ channel })} />
            {none ? <p className="text-sm text-muted-foreground">Nothing is sent. You can still read recent notifications below, and turning a way on does not send what came before.</p> : null}
            {settings.email && (settings.channel === 'email' || settings.channel === 'both') ? <p className="text-sm text-muted-foreground">Email goes to {settings.email}.</p> : null}
            {(problems || []).map((problem) => <Alert key={problem} variant="info"><AlertDescription>{problem}</AlertDescription></Alert>)}
            {settings.delivery_error ? <Alert variant="destructive"><AlertDescription>The last attempt to send failed: {settings.delivery_error}</AlertDescription></Alert> : null}
          </div>

          <div>
            <span className="form-label">Tell me about</span>
            <div className="mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)]">
              {settings.event_types.map((type) => (
                <Toggle key={type.key} label={type.label} description={type.description} checked={Boolean(settings.events[type.key])}
                  onChange={(on) => save({ events: { [type.key]: on } })} />
              ))}
            </div>
          </div>

          <ProjectSkips settings={settings} projects={projects} onChange={(project_skips) => save({ project_skips })} />

          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
            <Toggle label="Morning digest" description="One message with today's plan, what is overdue, pull requests waiting on you and what changed overnight. Nothing is sent on a morning with nothing in it."
              checked={settings.digest} onChange={(digestOn) => save({ digest: digestOn })}>
              <span className="mt-1.5 block"><TimeField label="Send at" value={settings.digest_time} disabled={!settings.digest} onChange={(digest_time) => save({ digest_time })} /></span>
              <span className="mt-1 block text-xs text-muted-foreground">In your planning time zone ({settings.timezone}).</span>
            </Toggle>
            <Toggle label="Quiet hours" description="Notifications wait until quiet hours end (the digest is held too). One that is a day old by then is dropped."
              checked={settings.quiet_hours} onChange={(quiet_hours) => save({ quiet_hours })}>
              <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-2">
                <TimeField label="From" value={settings.quiet_start} disabled={!settings.quiet_hours} onChange={(quiet_start) => save({ quiet_start })} />
                <TimeField label="Until" value={settings.quiet_end} disabled={!settings.quiet_hours} onChange={(quiet_end) => save({ quiet_end })} />
              </span>
            </Toggle>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button type="button" variant="outline" size="sm" onClick={sendTest} disabled={testing || none}>
              {testing ? <Spinner /> : <Send />} Send a test
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => digestAction('preview')} disabled={Boolean(digestBusy)}>
              {digestBusy === 'preview' ? <Spinner /> : <Eye />} Preview digest
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => digestAction('send')} disabled={Boolean(digestBusy) || none}>
              {digestBusy === 'send' ? <Spinner /> : <Mail />} Send digest now
            </Button>
            {saving ? <span className="text-sm text-muted-foreground">Saving…</span> : null}
          </div>
          {none ? <p className="-mt-3 text-sm text-muted-foreground">Choose push, email or both to send a test or the digest.</p> : null}
          {result ? (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 text-sm" role="status">
              {testLines(result).map((line) => (
                <p key={line.channel} className={line.ok ? 'text-success' : 'text-danger'}>{line.channel}: {line.text}</p>
              ))}
              {!testLines(result).length ? <p className="text-muted-foreground">No channel is on, so nothing was sent.</p> : null}
              {wantsPush(settings.channel) ? <p className="text-muted-foreground">The PM app on a Mac shows it within a few seconds while it is running.</p> : null}
            </div>
          ) : null}
          {digest ? <div className="rounded-md border p-3"><DigestView digest={digest} /></div> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Where push goes</CardTitle>
          <CardDescription>Push reaches your iPhones and iPads, and your Mac through the PM app.</CardDescription>
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Laptop className="size-4 text-muted-foreground" aria-hidden="true" />
            <span>Mac</span>
            <span className="text-muted-foreground">On a Mac, the PM app shows them while it is running.</span>
          </div>
          {settings.devices.length ? settings.devices.map((device) => (
            <div key={device.id} className="flex flex-wrap items-center gap-2">
              <Smartphone className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>{device.label || 'iPhone or iPad'}</span>
              <Badge variant="outline">{device.environment}</Badge>
              <span className="text-muted-foreground">{device.last_seen_at ? `last seen ${ago(device.last_seen_at)}` : ''}</span>
            </div>
          )) : <p className="text-muted-foreground">No iPhone or iPad is registered. Sign in to the pm app on one and allow notifications.</p>}
          {!settings.push_available ? <p className="text-muted-foreground">Push to iPhone and iPad is not set up on this pm: it needs an Apple push key (see docs/notifications.md).</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>In this browser</CardTitle>
          <CardDescription>Separate from the choices above: this browser shows a notification while pm is open in it.</CardDescription>
        </CardHeader>
        <CardContent>
          <Toggle label="Show them in this browser" checked={browser.enabled} onChange={chooseBrowser}
            description={permission === 'denied' ? 'The browser has blocked notifications for this site. Allow them in its settings first.' : permission === 'unsupported' ? 'This browser cannot show notifications.' : 'Only what you switched on above, and only while a pm tab is open.'} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent</CardTitle>
          <CardDescription>The latest notifications, whether or not they were sent anywhere.</CardDescription>
        </CardHeader>
        <CardContent>
          {inbox.notifications.length ? (
            <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] divide-y text-sm">
              {inbox.notifications.map((item) => (
                <li key={item.id} className="flex items-start gap-3 py-2">
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${item.unseen ? 'bg-sky-500' : 'bg-transparent'}`} role={item.unseen ? 'img' : undefined} aria-label={item.unseen ? 'Not seen yet' : undefined} />
                  <span className="min-w-0 flex-1">
                    {item.url ? <a className="font-medium hover:underline" href={item.url}>{item.title}</a> : <span className="font-medium">{item.title}</span>}
                    {item.body ? <span className="block truncate text-muted-foreground">{String(item.body).split('\n')[0]}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(item.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nothing yet.</p>}
        </CardContent>
      </Card>
    </section>
  );
}
