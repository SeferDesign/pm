import Link from 'next/link';
import { cn } from '../lib/utils.js';

/** A choice between a few views, kept in the address: `options` are `[value, label, href]`. */
export default function Segments({ label, value, options }) {
  return (
    <div className="inline-flex rounded-md bg-selected p-0.5" role="group" aria-label={label}>
      {options.map(([option, text, href]) => (
        <Link key={option} href={href} prefetch aria-current={value === option ? 'page' : undefined}
          className={cn('rounded-[6px] px-3.5 py-1 text-[13px]', value === option && 'bg-background')}>{text}</Link>
      ))}
    </div>
  );
}
