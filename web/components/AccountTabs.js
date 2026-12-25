'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '../lib/utils.js';

const tabs = [
  { href: '/settings/account/profile', label: 'Profile' },
  { href: '/settings/account/security', label: 'Security' },
  { href: '/settings/account/password', label: 'Password' },
  { href: '/settings/account/notifications', label: 'Notifications' },
  { href: '/settings/account/appearance', label: 'Appearance' },
  { href: '/settings/account/api-keys', label: 'API Keys' },
  { href: '/settings/account/mac-helper', label: 'Mac helper' }
];

/** The account pages' tabs. Each is a page of its own, so each is a link (prefetched, and openable in a new tab). */
export default function AccountTabs({ children }) {
  const pathname = usePathname();
  const activeTab = tabs.find((tab) => pathname === tab.href)?.href || tabs[0].href;

  return (
    <div className="grid min-w-0 gap-4">
      <nav aria-label="Account settings" className="grid h-auto w-full max-w-4xl grid-cols-2 items-center rounded-lg bg-muted p-1 text-muted-foreground sm:grid-cols-7">
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={tab.href === activeTab ? 'page' : undefined}
            className={cn('inline-flex w-full items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab.href === activeTab && 'bg-background text-foreground shadow-sm')}>
            {tab.label}
          </Link>
        ))}
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
