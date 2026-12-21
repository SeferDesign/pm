import BrandIcon from './BrandIcon.js';
import { Button } from '@seferdesign/ui';

/** One-click ways to get to a project's or client's things. `compact` shows just the logos (the label is the tooltip). */
export default function QuickLinks({ items, compact = false }) {
  if (!items.length) return null;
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
