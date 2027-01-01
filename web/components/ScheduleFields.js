'use client';

import { useEffect, useState } from 'react';
import { Bot, CalendarClock, Eye, GitMerge, MoonStar, Palette, Repeat2, Rocket, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { Input, RichSelect } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { runTonight } from '../lib/overnight.js';
import { today } from '../lib/format.js';
import { repeatChoices, repeatKey, ruleFor, showChoices, showDays, showValue, units, zone } from '../lib/repeat.js';
import { bareField } from '../lib/task-facts.js';
import { agentAppOptions } from './agentApps.js';

const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
const agentKinds = [
  { value: 'coding', label: 'Coding agent', icon: <Rocket /> },
  { value: 'research', label: 'Research', icon: <Search /> },
  { value: 'design', label: 'Design', icon: <Palette /> }
];
const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

/** The repeat of a task, with how often for a custom one or one that counts from when it is done. */
export function RepeatSelect({ rule, due, onChange, compact = false }) {
  const key = repeatKey(rule);
  // The compact chip is only its chosen row's icon, so there "Does not repeat" carries the field's own. A task's page offers no "none"
  // row while there is nothing set, so the closed field reads "None".
  const none = compact ? [{ value: 'none', label: 'Does not repeat', icon: <Repeat2 /> }] : key === 'none' ? [] : [{ value: 'none', label: 'None', icon: <X /> }];
  const options = [...none, ...repeatChoices(due || today()).map(({ value, label, brief }) => ({ value, label, icon: <Repeat2 />, ...(!compact && { triggerLabel: brief }) }))];
  return (
    <>
      <RichSelect aria-label="Repeat" {...(compact && { compactValue: 'none' })} value={key} options={options} placeholder="None" className={compact ? chip : bareField} onValueChange={(next) => onChange(ruleFor(next, rule))} />
      {key === 'custom' || key === 'done' ? (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          every
          <Input type="number" min="1" max="365" aria-label="Repeat every" className="h-7 w-16 px-2 text-xs" key={`${key}-${rule.every}`} defaultValue={rule.every}
            onBlur={(event) => { const every = Math.min(365, Math.max(1, Math.trunc(Number(event.target.value)) || 1)); if (every !== rule.every) onChange({ ...rule, every }); }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
          <select aria-label="Repeat unit" className="form-select h-7 w-auto py-0 text-xs" value={rule.unit} onChange={(event) => onChange({ ...rule, unit: event.target.value })}>
            {units.map((unit) => <option key={unit} value={unit}>{rule.every === 1 ? unit : `${unit}s`}</option>)}
          </select>
          {key === 'done' ? 'after it’s done' : null}
        </span>
      ) : null}
    </>
  );
}

export function ShowSelect({ days, onChange, bare = false }) {
  return <RichSelect aria-label="Show in lists" value={showValue(days)} options={showChoices(days).map((item) => ({ ...item, icon: <Eye /> }))} className={bare ? bareField : chip} onValueChange={(next) => onChange(showDays(next))} />;
}

/**
 * The agent to start when a task is due: which kind (coding needs a repository folder; design a connected tool), at what time, and for a
 * coding agent its folder and app.
 */
export function AgentSchedule({ agent, repos = [], designReady = false, onChange, compact = false }) {
  const kinds = agentKinds.filter((kind) => kind.value === agent?.type || (kind.value === 'coding' ? repos.length > 0 : kind.value === 'design' ? designReady : true));
  const choose = (type) => onChange(type === 'none' ? null : { time: '09:00', ...agent, type, ...(type === 'coding' && repos.length > 1 && !agent?.repo && { repo: repos[0] }) });
  return (
    <>
      <RichSelect aria-label="Run an agent when due" {...(compact && { compactValue: 'none' })} value={agent?.type ?? 'none'} className={chip} onValueChange={choose}
        options={[{ value: 'none', label: 'No agent', icon: <Bot /> }, ...kinds]} />
      {agent ? (
        <>
          {agent.after ? null : <Input type="time" aria-label="Start the agent at" className="h-7 w-auto px-2 text-xs" key={agent.time} defaultValue={agent.time}
            onBlur={(event) => { if (event.target.value && event.target.value !== agent.time) onChange({ ...agent, time: event.target.value }); }} />}
          {agent.type === 'coding' && repos.length > 1 ? (
            <RichSelect aria-label="Folder" value={agent.repo ?? repos[0]} className={chip} onValueChange={(repo) => onChange({ ...agent, repo })}
              options={repos.map((repo) => ({ value: repo, label: repoName(repo), icon: <CalendarClock /> }))} />
          ) : null}
          {agent.type === 'coding' ? (
            <RichSelect aria-label="App" value={agent.app ?? 'default'} className={chip} onValueChange={(app) => onChange({ ...agent, app: app === 'default' ? undefined : app })}
              options={agentAppOptions({ value: 'default', label: 'Default app', icon: <Bot /> })} />
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** A task page's rows for its schedule: Repeats (tasks made in pm), Shows (a repeating one) and Agent. Each change is saved at once. */
export function ScheduleProperties({ task, Property, only = null }) {
  const router = useRouter();
  const [schedule, setSchedule] = useState(task.schedule ?? null);
  const [designReady, setDesignReady] = useState(false);
  useEffect(() => { setSchedule(task.schedule ?? null); }, [task.schedule]);
  useEffect(() => {
    let live = true;
    apiFetch('/settings').then((found) => { if (live) setDesignReady(Boolean(found.design_tools?.length)); }).catch(() => {});
    return () => { live = false; };
  }, []);

  async function save(change) {
    const before = schedule;
    const next = { repeat: null, show_days: 0, agent: null, ...schedule, ...change };
    if (change.repeat && !schedule?.repeat && change.show_days === undefined) next.show_days = 0;
    setSchedule(next);
    try {
      const saved = await apiFetch(`/tasks/${task.id}/schedule`, { method: 'PUT', body: { repeat: next.repeat, show_days: next.show_days, agent: next.agent, zone: next.zone || zone() } });
      setSchedule(saved.schedule);
      router.refresh();
    } catch (error) {
      setSchedule(before);
      toast.error('Could not save the schedule', { description: error.message });
    }
  }

  const repeats = task.source === 'pm';
  const canRun = task.kind !== 'pr' && (repeats || task.due_date || task.planned_for);
  const agent = schedule?.agent ?? null;
  // Or once another open task of the project has merged.
  const [others, setOthers] = useState([]);
  const wanted = only === 'agent' && task.project_id;
  useEffect(() => {
    let live = true;
    if (wanted) apiFetch(`/tasks?project=${task.project_id}&state=open`).then((found) => { if (live) setOthers(found.filter((item) => item.id !== task.id && item.kind !== 'pr')); }).catch(() => {});
    return () => { live = false; };
  }, [wanted, task.project_id, task.id]);
  const prior = agent?.after ? others.find((item) => item.id === agent.after) || (schedule.after?.id === agent.after ? schedule.after : { id: agent.after, title: 'another task' }) : null;
  const waits = [...(prior && !others.some((item) => item.id === prior.id) ? [prior] : []), ...others];
  const starts = [
    ...(canRun ? [{ value: 'due', label: 'When due', icon: <CalendarClock /> }] : agent?.after ? [] : [{ value: 'due', label: 'Not scheduled', icon: <X /> }]),
    { value: 'tonight', label: 'Tonight', icon: <MoonStar /> },
    ...waits.map((item) => ({ value: String(item.id), label: `After ${item.title}`, icon: <GitMerge /> }))
  ];
  const startAfter = (value) => {
    // Once, not on a schedule: it is queued, and what is scheduled stays as it is.
    if (value === 'tonight') return runTonight(task.id);
    if (value === 'due') {
      if (agent) save({ agent: { ...agent, after: undefined } });
      return;
    }
    const repos = task.project_repos || [];
    save({ agent: { ...(agent || { type: repos.length ? 'coding' : 'research', time: '09:00', ...(repos.length > 1 && { repo: repos[0] }) }), after: Number(value) } });
  };
  return (
    <>
      {!only && repeats ? <Property label="Repeats"><RepeatSelect rule={schedule?.repeat ?? null} due={task.due_date} onChange={(repeat) => save({ repeat })} /></Property> : null}
      {!only && schedule?.repeat ? <Property label="Shows"><ShowSelect bare days={schedule.show_days} onChange={(show_days) => save({ show_days })} /></Property> : null}
      {only === 'agent' && (canRun || agent || others.length) ? (
        <div className="grid min-w-0 content-start gap-0.5 text-sm lg:grid-cols-[5rem_minmax(0,1fr)] lg:items-start lg:gap-2">
          <span className="text-muted-foreground lg:pt-1">{waits.length ? 'Start' : 'When due'}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {waits.length ? <RichSelect aria-label="Start" value={agent?.after ? String(agent.after) : 'due'} options={starts} className={chip} onValueChange={startAfter} /> : null}
            {canRun || agent ? <AgentSchedule agent={agent} repos={task.project_repos || []} designReady={designReady} onChange={(next) => save({ agent: next })} /> : null}
            {agent?.type === 'coding' ? (
              <>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={agent.open_pr ?? task.open_pr} onChange={(event) => save({ agent: { ...agent, open_pr: event.target.checked } })} /> Open a PR</label>
                {(agent.open_pr ?? task.open_pr) ? <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={agent.ai_review ?? task.ai_review} onChange={(event) => save({ agent: { ...agent, ai_review: event.target.checked, ...(event.target.checked && { auto_merge: false }) } })} /> AI review</label> : null}
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={agent.auto_merge ?? task.auto_merge} onChange={(event) => save({ agent: { ...agent, auto_merge: event.target.checked, ...(event.target.checked && { ai_review: false }) } })} /> Merge</label>
              </>
            ) : null}
            {schedule?.run_error ? <span className="w-full text-xs text-danger" role="alert">{schedule.run_error}</span> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
