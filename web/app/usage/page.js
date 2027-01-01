import Link from 'next/link';
import { getApiData, query } from '../../lib/api.js';
import { costText, shortDay, tokensText } from '../../lib/format.js';
import Notice from '../../components/Notice.js';
import { PageHeading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, SegmentedControl } from '@seferdesign/ui';
import UsageLimits from '../../components/UsageLimits.js';
import UsageReading from '../../components/UsageReading.js';

export const metadata = { title: 'Usage' };

const groupings = { day: 'By day', week: 'By week', month: 'By month' };
const groupingNames = { day: 'Day', week: 'Week', month: 'Month' };
const label = { day: (period) => period.slice(5), week: (period) => `Week of ${period.slice(5)}`, month: (period) => period };

function CostTable({ title, rows, name, link, rest = null }) {
  if (!rows?.length && !rest) return null;
  return (
    <section className="grid gap-2">
      <div className="section-heading"><h2>{title}</h2></div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{title.replace('By ', '').replace(/^\w/, (letter) => letter.toUpperCase())}</TableHead>
              <TableHead className="numeric-cell">Estimated cost</TableHead>
              <TableHead className="numeric-cell">Tokens</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows || []).map((row, index) => (
              <TableRow key={`${name(row)}-${index}`} className={link ? 'relative hover:bg-muted/60' : undefined}>
                <TableCell>{link ? <Link href={link(row)} className="after:absolute after:inset-0">{name(row)}</Link> : name(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{costText(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{tokensText(row.total_tokens)}</TableCell>
              </TableRow>
            ))}
            {rest ? (
              <TableRow className="text-muted-foreground">
                <TableCell title="Work on other branches">Not tied to a task</TableCell>
                <TableCell className="text-right tabular-nums">{costText(rest)}</TableCell>
                <TableCell className="text-right tabular-nums">{tokensText(rest.total_tokens)}</TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export default async function UsagePage({ searchParams }) {
  const params = await searchParams;
  const by = Object.hasOwn(groupings, params.by) ? params.by : 'day';
  const { data, error } = await getApiData(`/usage${query({ by, days: params.days })}`);
  if (error) return <Notice>{error}</Notice>;
  const peak = Math.max(...data.series.map((item) => item.cost_usd), 0.0001);
  return (
    <>
      <PageHeading title={<span title="Agent usage on this Mac, estimated at list price">Usage</span>}>
        {data.series.length ? <SegmentedControl Link={Link} linkProps={{ prefetch: true }} itemClassName="px-3.5" label="Group by" value={by} options={Object.entries(groupingNames).map(([value, label]) => ({ value, label, href: `/usage${query({ by: value, days: params.days })}` }))} /> : null}
      </PageHeading>
      <UsageReading reading={data.reading} />
      <UsageLimits limits={data.limits} />
      {data.series.length ? (
      <section className="grid gap-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tabular-nums" aria-label={`Estimated cost ${costText(data.totals)}`}>{costText(data.totals)}</span>
          <span className="text-sm text-muted-foreground">estimated cost, {shortDay(data.from)} to {shortDay(data.to)}</span>
        </div>
        <p className="text-sm text-muted-foreground">
          <span title={`${tokensText(data.totals.input_tokens)} in, ${tokensText(data.totals.output_tokens)} out, ${tokensText(data.totals.cache_read_tokens + data.totals.cache_creation_tokens)} cached`}>{tokensText(data.totals.total_tokens)} tokens</span>
          {data.totals.unpriced_tokens ? `, ${tokensText(data.totals.unpriced_tokens)} with no price left out of the cost` : ''}
        </p>
        {data.series.length ? (
          <div className="mt-3 flex h-32 items-end gap-0.5" role="img" aria-label={`Estimated cost ${groupings[by].toLowerCase()}`}>
            {data.series.map((item) => (
              <div key={item.period} className="min-w-1 flex-1 rounded-t bg-primary/70 hover:bg-primary" style={{ height: `${Math.max((item.cost_usd / peak) * 100, 2)}%` }} title={`${label[by](item.period)}: ${costText(item)}, ${tokensText(item.total_tokens)} tokens`} />
            ))}
          </div>
        ) : null}
        <div className="flex justify-between text-xs text-muted-foreground"><span>{label[by](data.series[0].period)}</span><span>{data.series.length > 1 ? label[by](data.series.at(-1).period) : null}</span></div>
      </section>
      ) : <p className="text-sm text-muted-foreground">No usage yet.</p>}
      <CostTable title="By client" rows={data.by_client} name={(row) => row.client_name || 'No client'} link={(row) => (row.client_slug ? `/clients/${row.client_slug}` : '/clients')} />
      <CostTable title="By model" rows={data.by_model} name={(row) => row.model} />
      <CostTable title="By task" rows={data.top_tasks} name={(row) => row.title} link={(row) => `/tasks/${row.task_id}`} rest={data.not_tied_to_a_task.total_tokens ? data.not_tied_to_a_task : null} />
    </>
  );
}
