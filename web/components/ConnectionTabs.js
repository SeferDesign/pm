'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const tabs = [
  { href: '/connections/sources', label: 'Sources' },
  { href: '/connections/accounts', label: 'Accounts' }
];

/** The two tabs of Connections. Linear's page belongs to Sources, so it keeps that tab lit. */
export default function ConnectionTabs() {
  const pathname = usePathname();
  const active = pathname.startsWith('/connections/accounts') ? '/connections/accounts' : '/connections/sources';
  return (
    <nav aria-label="Connections" className="inline-flex w-fit items-center rounded-lg bg-muted p-1 text-muted-foreground">
      {tabs.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={tab.href === active ? 'page' : undefined}
          className={cn('inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab.href === active ? 'bg-background text-foreground shadow-sm' : 'hover:text-foreground')}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
