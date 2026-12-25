import Link from 'next/link';
import { AppWindow, Cpu, CircleDot, Shapes } from 'lucide-react';
import { getApiData } from '../../lib/api.js';
import AgentRuns from '../../components/AgentRuns.js';
import { agentAppLabels } from '../../components/agentApps.js';
import Notice from '../../components/Notice.js';
import { Button, PageHeading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@seferdesign/ui';
import { kindLabels, mergedText, outcomeLabels } from '../../lib/agent-runs.js';
import { dayIn, dayWord } from '../../lib/format.js';
import FilterBar from '../../components/FilterBar.js';
import FilterSelect from '../../components/FilterSelect.js';

export const metadata = { title: 'Agent Runs' };

const windows = [[30, '30 days'], [90, '90 days'], [365, 'A year']];
const filters = ['app', 'model', 'kind', 'outcome'];
const more = 30;

function RunTable({ title, rows, name, filter }) {
  if (!rows.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{title.replace('By a', 'A').replace('By m', 'M').replace('By k', 'K')}</TableHead>
              <TableHead className="numeric-cell">Runs</TableHead>
              <TableHead className="numeric-cell">Merged</TableHead>
              <TableHead className="numeric-cell">Open</TableHead>
              <TableHead className="numeric-cell">Closed or none</TableHead>
              <TableHead className="numeric-cell">Failed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="relative hover:bg-muted/60">
                <TableCell><Link href={filter(row)} prefetch className="after:absolute after:inset-0">{name(row)}</Link></TableCell>
                <TableCell className="text-right tabular-nums">{row.runs}</TableCell>
                <TableCell className="text-right tabular-nums">{mergedText(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.pr_open + row.working + row.needs_you + row.open}</TableCell>
                <TableCell className="text-right tabular-nums">{row.closed + row.no_pr}</TableCell>
                <TableCell className="text-right tabular-nums">{row.failed}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** The runs (newest first) under the day each started. */
function byDay(runs) {
  const days = new Map();
  for (const run of runs) {
    const day = dayIn(run.started_at);
    days.set(day, [...(days.get(day) || []), run]);
  }
  return [...days];
}

export default async function AgentRunsPage({ searchParams }) {
  const params = await searchParams;
  const asked = params.days;
  const days = windows.some(([value]) => String(value) === asked) ? Number(asked) : 90;
  const chosen = Object.fromEntries(filters.filter((name) => params[name]).map((name) => [name, String(params[name])]));
  const limit = Math.min(Number(params.limit) || more, 200);
  const href = (over) => `/agents?${new URLSearchParams({ days: String(days), ...chosen, ...over })}`;
  const { data, error } = await getApiData(`/agent-runs?${new URLSearchParams({ days: String(days), ...chosen, limit: String(limit) })}`);
  if (error) return <Notice>{error}</Notice>;
  // The range is hidden only when no range has a run.
  const none = data.runs === 0 && (days === 365 ? true : (await getApiData('/agent-runs?days=365')).data?.runs === 0);
  return (
    <>
      <PageHeading title={<span title="Only T3 Code runs are followed">Agent Runs</span>}>
        {none ? null : <div className="flex gap-1 text-sm">
          {windows.map(([value, label]) => (
            <Link key={value} href={href({ days: String(value) })} prefetch className={value === days ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}>{label}</Link>
          ))}
        </div>}
      </PageHeading>
      {data.runs === 0 ? (
        <p className="text-sm text-muted-foreground">No agent runs</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {data.runs} {data.runs === 1 ? 'run' : 'runs'}, {data.merged} ended in a merged pull request{data.followed ? ` (${Math.round((data.merged / data.followed) * 100)}% of the ${data.followed} that were followed)` : ''}.
          </p>
          <RunTable title="By app" rows={data.by_app} name={(row) => agentAppLabels[row.app] || row.app} filter={(row) => href({ app: row.app })} />
          <RunTable title="By model" rows={data.by_model} name={(row) => `${agentAppLabels[row.app] || row.app}, ${row.model || 'default model'}`} filter={(row) => href({ app: row.app, model: row.model || 'default' })} />
          <RunTable title="By kind" rows={data.by_kind} name={(row) => kindLabels[row.kind] || row.kind} filter={(row) => href({ kind: row.id })} />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">Latest</h2>
            <FilterBar action="/agents" active={Object.keys(chosen).length > 0} clear={`/agents?days=${days}`} key={JSON.stringify(chosen)}>
              <input type="hidden" name="days" value={days} />
              <FilterSelect name="app" defaultValue={chosen.app ?? ''} compactValue="" aria-label="App"
                options={[{ value: '', label: 'Any app', icon: <AppWindow /> }, ...data.by_app.map((row) => ({ value: row.app, label: agentAppLabels[row.app] || row.app, icon: <AppWindow /> }))]} />
              <FilterSelect name="model" defaultValue={chosen.model ?? ''} compactValue="" aria-label="Model"
                options={[{ value: '', label: 'Any model', icon: <Cpu /> }, ...[...new Set(data.by_model.map((row) => row.model || 'default'))].map((model) => ({ value: model, label: model === 'default' ? 'Default model' : model, icon: <Cpu /> }))]} />
              <FilterSelect name="kind" defaultValue={chosen.kind ?? ''} compactValue="" aria-label="Kind"
                options={[{ value: '', label: 'Any kind', icon: <Shapes /> }, ...data.by_kind.map((row) => ({ value: row.id, label: kindLabels[row.kind] || row.kind, icon: <Shapes /> }))]} />
              <FilterSelect name="outcome" defaultValue={chosen.outcome ?? ''} compactValue="" aria-label="Outcome"
                options={[{ value: '', label: 'Any outcome', icon: <CircleDot /> }, ...['failed', 'needs_you', 'merged'].map((value) => ({ value, label: outcomeLabels[value], icon: <CircleDot /> }))]} />
            </FilterBar>
            {byDay(data.recent).map(([day, runs]) => (
              <div key={day} className="grid gap-1">
                <h3 className="text-sm font-medium text-muted-foreground first-letter:uppercase">{dayWord(day)}</h3>
                <AgentRuns runs={runs} showTask />
              </div>
            ))}
            {!data.recent.length ? <p className="text-sm text-muted-foreground">No runs match.</p> : null}
            {data.recent.length >= limit && limit < 200 ? <div><Button asChild variant="outline" size="sm"><Link href={href({ limit: String(limit + more) })} scroll={false} prefetch>Show more</Link></Button></div> : null}
          </section>
        </>
      )}
    </>
  );
}
