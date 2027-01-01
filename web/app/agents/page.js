import Link from 'next/link';
import Form from 'next/form';
import { AppWindow, Cpu, CircleDot, Shapes } from 'lucide-react';
import { getApiData } from '../../lib/api.js';
import AgentRuns from '../../components/AgentRuns.js';
import { agentAppLabels } from '../../components/agentApps.js';
import Notice from '../../components/Notice.js';
import { Button, FilterMenu, PageHeading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, SegmentedControl } from '@seferdesign/ui';
import { kindLabels, mergedText, outcomeLabels } from '../../lib/agent-runs.js';
import { dayIn, dayWord } from '../../lib/format.js';

export const metadata = { title: 'Agent Runs' };

const windows = [[30, '30 days'], [90, '90 days'], [365, 'A year']];
const filters = ['app', 'model', 'kind', 'outcome'];
const more = 30;

const headed = 'text-[0.78125rem] font-semibold text-muted-foreground';

/** What the runs came to, one table: by app, by model and by kind. Choosing a row filters the runs below. */
function RunTable({ groups }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead><span className="sr-only">Group</span></TableHead>
            <TableHead className="numeric-cell">Runs</TableHead>
            <TableHead className="numeric-cell">Merged</TableHead>
            <TableHead className="numeric-cell">Did not start</TableHead>
          </TableRow>
        </TableHeader>
        {groups.filter((group) => group.rows.length).map(({ title, rows, name, filter }) => (
          <TableBody key={title}>
            <TableRow>
              <TableHead colSpan={4} scope="rowgroup" className={`pt-4 ${headed}`}>{title}</TableHead>
            </TableRow>
            {rows.map((row) => (
              <TableRow key={row.id} className="relative hover:bg-muted/60">
                <TableCell><Link href={filter(row)} prefetch className="after:absolute after:inset-0">{name(row)}</Link></TableCell>
                <TableCell className="text-right tabular-nums">{row.runs}</TableCell>
                <TableCell className="text-right tabular-nums">{mergedText(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.failed}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        ))}
      </Table>
    </div>
  );
}

/** How the AI reviews went: by the model that reviewed, and by who wrote the pull request. */
function ReviewTable({ reviews }) {
  const share = (count, of) => (of ? `${Math.round((count / of) * 100)}%` : '');
  const each = (total, of) => (of ? (total / of).toFixed(1) : '');
  const groups = [
    { title: 'Reviewer', heads: ['Reviews', 'Passed', 'Must fix', 'Dismissed'], rows: reviews.by_reviewer, name: (row) => row.model || 'Default model', cells: (row) => [row.reviews, share(row.passed, row.reviews), each(row.must_fix, row.reviews), row.dismissed] },
    { title: 'Author', heads: ['Pull requests', 'Passed first', 'Reviews each'], rows: reviews.by_author, name: (row) => `${agentAppLabels[row.app] || row.app}, ${row.model || 'default model'}`, cells: (row) => [row.pulls, share(row.passed_first, row.pulls), each(row.reviews, row.pulls)] }
  ].filter((group) => group.rows.length);
  if (!groups.length) return null;
  return (
    <section className="grid gap-2">
      <div className="section-heading"><h2>AI reviews</h2></div>
      {groups.map(({ title, heads, rows, name, cells }) => (
        <div key={title} className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{title}</TableHead>
                {heads.map((head) => <TableHead key={head} className="numeric-cell">{head}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{name(row)}</TableCell>
                  {cells(row).map((cell, index) => <TableCell key={heads[index]} className="text-right tabular-nums">{cell}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ))}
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
  const options = (name, label, icon, any, list) => ({ name, label, icon, value: chosen[name], options: [{ value: '', label: any, icon }, ...list.map(([value, text]) => ({ value, label: text, icon }))] });
  const href = (over) => `/agents?${new URLSearchParams({ days: String(days), ...chosen, ...over })}`;
  const { data, error } = await getApiData(`/agent-runs?${new URLSearchParams({ days: String(days), ...chosen, limit: String(limit) })}`);
  if (error) return <Notice>{error}</Notice>;
  // The range is hidden only when no range has a run.
  const none = data.runs === 0 && (days === 365 ? true : (await getApiData('/agent-runs?days=365')).data?.runs === 0);
  return (
    <>
      <PageHeading title={<span title="Only T3 Code runs are followed">Agent Runs</span>}
        centre={none ? null : <SegmentedControl Link={Link} linkProps={{ prefetch: true }} itemClassName="px-3.5" label="Range" value={days} options={windows.map(([value, label]) => ({ value, label, href: href({ days: String(value) }) }))} />}>
        {data.runs === 0 && !Object.keys(chosen).length ? null : (
          <Form action="/agents" className="flex flex-wrap items-center justify-end gap-2">
            <input type="hidden" name="days" value={days} />
            <FilterMenu key={JSON.stringify(chosen)} filters={[
              options('app', 'App', <AppWindow />, 'Any app', data.by_app.map((row) => [row.app, agentAppLabels[row.app] || row.app])),
              options('model', 'Model', <Cpu />, 'Any model', [...new Set(data.by_model.map((row) => row.model || 'default'))].map((model) => [model, model === 'default' ? 'Default model' : model])),
              options('kind', 'Kind', <Shapes />, 'Any kind', data.by_kind.map((row) => [row.id, kindLabels[row.kind] || row.kind])),
              options('outcome', 'Outcome', <CircleDot />, 'Any outcome', ['failed', 'needs_you', 'merged'].map((value) => [value, outcomeLabels[value]]))
            ]} />
          </Form>
        )}
      </PageHeading>
      {data.runs === 0 ? (
        <p className="text-sm text-muted-foreground">No agent runs</p>
      ) : (
        <>
          <RunTable groups={[
            { title: 'By app', rows: data.by_app, name: (row) => agentAppLabels[row.app] || row.app, filter: (row) => href({ app: row.app }) },
            { title: 'By model', rows: data.by_model, name: (row) => `${agentAppLabels[row.app] || row.app}, ${row.model || 'default model'}`, filter: (row) => href({ app: row.app, model: row.model || 'default' }) },
            { title: 'By kind', rows: data.by_kind, name: (row) => kindLabels[row.kind] || row.kind, filter: (row) => href({ kind: row.id }) }
          ]} />
          {data.reviews ? <ReviewTable reviews={data.reviews} /> : null}
          <section className="grid gap-2">
            <div className="section-heading"><h2>Latest</h2></div>
            {byDay(data.recent).map(([day, runs]) => (
              <div key={day} className="grid gap-1">
                <h3 className="text-xs text-muted-foreground first-letter:uppercase">{dayWord(day)}</h3>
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
