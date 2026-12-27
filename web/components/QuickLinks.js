import BrandIcon from './BrandIcon.js';
import { Button } from '@seferdesign/ui';

/** One-click ways to get to a project's or client's things. `compact` shows just the logos (the label is the tooltip). */
export default function QuickLinks({ items, compact = false, list = false }) {
  if (!items.length) return null;
  if (list) {
    return (
      <nav className="grid gap-2" aria-label="Quick links">
        {items.map((item) => (
          <a key={item.href} href={item.href} title={item.label} {...(item.external ? { target: '_blank', rel: 'noreferrer' } : {})} className="flex min-w-0 items-center gap-2.5 text-[13px] hover:underline">
            <BrandIcon source={item.source} className="size-3.5 shrink-0" /><span className="truncate">{item.label}</span>
          </a>
        ))}
      </nav>
    );
  }
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label="Quick links">
      {items.map((item) => (
        <Button key={item.href} asChild variant="outline" size={compact ? 'icon' : 'sm'} className={compact ? 'size-7' : 'max-w-64'}>
          <a href={item.href} title={item.label} aria-label={item.label} {...(item.external ? { target: '_blank', rel: 'noreferrer' } : {})}>
            <BrandIcon source={item.source} className={compact ? 'size-3.5' : 'size-4'} />
            {compact ? null : <span className="truncate">{item.label}</span>}
          </a>
        </Button>
      ))}
    </nav>
  );
}
