import Link from 'next/link';
import { PaceBadge } from './ClientRetainer.js';
import { ColorDot, Empty, EmptyDescription } from '@seferdesign/ui';

/** The clients whose retainer needs a look this week: behind pace, or over it or heading there. Read from Biz, so it is streamed in. */
export default async function StartOfWeekRetainers({ retainers }) {
  const { data, error } = await retainers;
  if (error) return <p className="text-sm text-muted-foreground">Retainers could not be read: {error}</p>;
  const items = (data?.items || []).filter((item) => item.available && (item.warning || item.over || item.pace === 'behind'));
  if (!items.length) return <Empty className="flex-none items-start border px-4 py-4 text-left md:px-4 md:py-4"><EmptyDescription>Every retainer that could be read is on track, or none is set.</EmptyDescription></Empty>;
  return (
    <ul className="grid gap-2" data-testid="week-retainers">
      {items.map((item) => (
        <li key={item.client} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-card px-3 py-2 text-sm">
          <ColorDot color={item.client_color} />
          <Link href={`/clients/${item.client}`} className="font-medium hover:underline">{item.client_name}</Link>
          <PaceBadge item={item} />
          <span className="min-w-0 basis-full text-muted-foreground sm:basis-auto sm:flex-1">{item.message}</span>
        </li>
      ))}
    </ul>
  );
}
