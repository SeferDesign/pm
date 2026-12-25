import Link from 'next/link';
import { Calendar, CalendarDays, CalendarRange } from 'lucide-react';
import { getApiData, query } from '../../lib/api.js';
import { costText, shortDay, tokensText } from '../../lib/format.js';
import FilterSelect from '../../components/FilterSelect.js';
import FilterBar from '../../components/FilterBar.js';
import Notice from '../../components/Notice.js';
import { PageHeading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@seferdesign/ui';
import UsageLimits from '../../components/UsageLimits.js';
import UsageReading from '../../components/UsageReading.js';

export const metadata = { title: 'Usage' };

const groupings = { day: 'By day', week: 'By week', month: 'By month' };
const groupingIcons = { day: <Calendar />, week: <CalendarDays />, month: <CalendarRange /> };
const label = { day: (period) => period.slice(5), week: (period) => `Week of ${period.slice(5)}`, month: (period) => period };

function CostTable({ title, rows, name, link }) {
  if (!rows?.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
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
            {rows.map((row, index) => (
              <TableRow key={`${name(row)}-${index}`}>
                <TableCell>{link ? <Link href={link(row)} className="hover:underline">{name(row)}</Link> : name(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{costText(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{tokensText(row.total_tokens)}</TableCell>
              </TableRow>
            ))}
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
      <PageHeading title={<span title="Agent usage on this Mac, estimated at list price">Usage</span>} />
      {data.series.length || params.by || params.days ? <FilterBar action="/usage" submit="Show">
        <FilterSelect name="by" defaultValue={by} className="w-40" aria-label="Group by" options={Object.entries(groupings).map(([value, text]) => ({ value, label: text, icon: groupingIcons[value] }))} />
      </FilterBar> : null}
      <UsageReading reading={data.reading} />
      <UsageLimits limits={data.limits} />
      {data.series.length ? (
      <section className="grid gap-1 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-2xl font-semibold tabular-nums" aria-label={`Estimated cost ${costText(data.totals)}`}>{costText(data.totals)}</span>
          <span className="text-sm text-muted-foreground">estimated cost, {shortDay(data.from)} to {shortDay(data.to)}</span>
        </div>
        <p className="text-sm text-muted-foreground">
          {tokensText(data.totals.total_tokens)} tokens: {tokensText(data.totals.input_tokens)} in, {tokensText(data.totals.output_tokens)} out, {tokensText(data.totals.cache_read_tokens + data.totals.cache_creation_tokens)} cached.
          {data.totals.unpriced_tokens ? ` ${tokensText(data.totals.unpriced_tokens)} tokens are for models with no price, so the cost leaves them out.` : ''}
        </p>
        {data.series.length ? (
          <div className="mt-3 flex h-24 items-end gap-0.5" role="img" aria-label={`Estimated cost ${groupings[by].toLowerCase()}`}>
            {data.series.map((item) => (
              <div key={item.period} className="min-w-1 flex-1 rounded-t bg-primary/70" style={{ height: `${Math.max((item.cost_usd / peak) * 100, 2)}%` }} title={`${label[by](item.period)}: ${costText(item)}, ${tokensText(item.total_tokens)} tokens`} />
            ))}
          </div>
        ) : null}
      </section>
      ) : <p className="text-sm text-muted-foreground">No usage yet.</p>}
      <CostTable title={groupings[by]} rows={[...data.series].reverse()} name={(row) => label[by](row.period)} />
      <CostTable title="By model" rows={data.by_model} name={(row) => row.model} />
      <CostTable title="By client" rows={data.by_client} name={(row) => row.client_name || 'No client'} link={(row) => (row.client_slug ? `/clients/${row.client_slug}` : '/clients')} />
      <CostTable title="Busiest tasks" rows={data.top_tasks} name={(row) => row.title} link={(row) => `/tasks/${row.task_id}`} />
      {data.not_tied_to_a_task.total_tokens ? <p className="text-sm text-muted-foreground">Not tied to a task (work on other branches): {costText(data.not_tied_to_a_task)}, {tokensText(data.not_tied_to_a_task.total_tokens)} tokens.</p> : null}
    </>
  );
}
