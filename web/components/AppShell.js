'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Bell, Bot, CalendarCheck, CalendarClock, CalendarDays, CalendarRange, ChevronDown, ChevronsUpDown, CircleDot, FolderKanban, Gauge, KeyRound, ListTodo, LogOut, NotebookPen, Plug, RefreshCw, UserRound, Users, Lock } from 'lucide-react';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar
} from './ui/sidebar.js';
import { apiFetch } from '../lib/client-api.js';
import { isDevelopmentBuild, releaseCheckResult } from '../lib/release.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { BrandLockup, BrandProvider } from './Brand.js';
import SearchPalette from './SearchPalette.js';
import BrowserNotifications from './BrowserNotifications.js';
import SyncButton from './SyncButton.js';

// Needs Me follows Today and is always there: greyed (and still a link) while nothing needs you (agents, pull requests, reviews, overdue tasks and the like).
const attentionItem = { href: '/attention', label: 'Needs Me', icon: Bell, iconColor: 'text-danger' };

// Focus: what you do now, then what is under way, then what is coming. (The sections keep their saved ids, work, routine, library and system, so what you folded stays folded.)
const work = [
  { href: '/', label: 'Today', icon: CalendarCheck, iconColor: 'text-muted-foreground' },
  { href: '/in-progress', label: 'In Progress', icon: CircleDot, iconColor: 'text-muted-foreground' },
  { href: '/upcoming', label: 'Upcoming', icon: CalendarDays, iconColor: 'text-muted-foreground' }
];

// Plan and Review: plan a day or a week, and look at a week (ahead for the ones to come, back at the ones gone). Ending the day is on Today.
const routine = [
  { href: '/plan', label: 'Plan', icon: CalendarClock, iconColor: 'text-muted-foreground' },
  { href: '/week', label: 'Week', icon: CalendarRange, iconColor: 'text-muted-foreground' }
];

// Browse: every task, project, client and note, whatever its day.
const library = [
  { href: '/tasks', label: 'Tasks', icon: ListTodo, iconColor: 'text-muted-foreground' },
  { href: '/projects', label: 'Projects', icon: FolderKanban, iconColor: 'text-muted-foreground' },
  { href: '/clients', label: 'Clients', icon: Users, iconColor: 'text-muted-foreground' },
  { href: '/notes', label: 'Notes', icon: NotebookPen, iconColor: 'text-muted-foreground' }
];

// Connect: where tasks come from (Sources), who pm reads them as (Accounts), and what the agents did and cost. Linear's page is part of Sources.
const system = [
  { href: '/connections/sources', label: 'Sources', icon: Plug, iconColor: 'text-muted-foreground', also: ['/connections/linear'] },
  { href: '/connections/accounts', label: 'Accounts', icon: KeyRound, iconColor: 'text-muted-foreground' },
  { href: '/agents', label: 'Agent Runs', icon: Bot, iconColor: 'text-muted-foreground' },
  { href: '/usage', label: 'Usage', icon: Gauge, iconColor: 'text-muted-foreground' }
];

function NavItem({ pathname, item }) {
  const { setOpenMobile } = useSidebar();
  const active = item.href === '/' ? pathname === '/' : [item.href, ...(item.also || [])].some((href) => pathname === href || pathname.startsWith(`${href}/`));
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
        <Link href={item.href} aria-current={active ? 'page' : undefined} onClick={() => setOpenMobile(false)} className={item.quiet && !active ? 'opacity-50' : undefined}>
          <item.icon className={active && item.iconColor === 'text-muted-foreground' ? 'text-foreground' : item.quiet ? 'text-muted-foreground' : item.iconColor} {...item.iconProps} />
          <span>{item.label}</span>
          {item.count ? <span className="ml-auto rounded-full bg-danger px-1.5 text-[11px] font-medium leading-5 text-background tabular-nums group-data-[collapsible=icon]:hidden" aria-label={`${item.count} need${item.count === 1 ? 's' : ''} you`}>{item.count}</span> : null}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * A sidebar section: its name folds it away (and brings it back). With the sidebar shrunk to icons there is no name to click,
 * so every section shows its icons whatever was folded.
 */
function NavGroup({ pathname, id, label, items, folded, onToggle }) {
  const { state } = useSidebar();
  const hidden = folded && state !== 'collapsed';
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="p-0">
        <button type="button" onClick={() => onToggle(id)} aria-expanded={!hidden} aria-controls={`nav-${id}`} title={hidden ? `Show ${label}` : `Hide ${label}`}
          className="flex h-8 w-full items-center justify-between rounded-md px-2 text-left hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
          {label}
          <ChevronDown className={`size-3.5 transition-transform ${hidden ? '-rotate-90' : ''}`} aria-hidden="true" />
        </button>
      </SidebarGroupLabel>
      <SidebarGroupContent id={`nav-${id}`} hidden={hidden}>
        <SidebarMenu>
          {items.map((item) => <NavItem key={item.href} pathname={pathname} item={item} />)}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function SidebarBrand({ brand }) {
  const { state } = useSidebar();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild size="lg" className="group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!">
          <Link href="/" aria-label={brand.name ? `pm, ${brand.name}` : 'pm'} className="flex h-full min-h-12 w-full items-center gap-2.5 overflow-hidden rounded-md px-2 py-2 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <BrandLockup brand={brand} showLogo={state !== 'collapsed'} />
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// Pages shown without the app around them: signing in, recovering a password, and approving an app.
const barePaths = ['/login', '/forgot-password', '/reset-password', '/oauth', '/open'];

function AccountMenu({ user, version, readOnly, demo }) {
  const router = useRouter();
  async function signOut() {
    try { await apiFetch('/auth/logout', { method: 'POST' }); } catch { /* the cookie is cleared by the redirect below anyway */ }
    router.replace('/login');
    router.refresh();
  }
  const [checking, setChecking] = useState(false);
  // Clicking the release number looks for a newer release now (the server reads GitHub, not waiting for its own timed read). A newer one
  // means a deploy has replaced what this tab loaded, so the page reloads to get it.
  async function checkForUpdate(event) {
    event.preventDefault();
    if (checking) return;
    setChecking(true);
    try {
      const found = await apiFetch('/release/check', { method: 'POST' });
      const result = releaseCheckResult(version, found?.latest_release);
      if (result === 'behind') {
        toast.success(`Release ${found.latest_release.version} is out. Reloading…`);
        setTimeout(() => window.location.reload(), 800);
      } else if (result === 'current') {
        toast.success(`You have the newest release, ${version}.`);
      } else {
        toast.error(found?.ok === false ? 'Could not read the newest release from GitHub. Try again in a moment.' : 'The server does not say which release is newest.');
      }
    } catch (error) {
      toast.error(error.message);
    } finally {
      setChecking(false);
    }
  }
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" tooltip={name} className="group-data-[collapsible=icon]:p-0!">
          <UserRound aria-hidden="true" />
          <span className="grid min-w-0 flex-1 text-left leading-tight">
            <span className="truncate text-sm font-medium">{name}</span>
            {name !== user.email ? <span className="truncate text-xs text-muted-foreground">{user.email}</span> : null}
          </span>
          <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
        <DropdownMenuItem asChild><Link href="/settings/account"><UserRound aria-hidden="true" /> Account Settings</Link></DropdownMenuItem>
        <DropdownMenuItem onSelect={signOut}><LogOut aria-hidden="true" /> Sign Out</DropdownMenuItem>
        <DropdownMenuSeparator />
        {isDevelopmentBuild(version)
          ? <div className="px-2 py-1.5 text-xs text-muted-foreground">{`Dev build ${version.replace(/^dev-?/, '')}`.trim()}</div>
          : <DropdownMenuItem onSelect={checkForUpdate} className="text-xs text-muted-foreground" title="Check for a newer release"><RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} /> {checking ? 'Checking for updates…' : `Release ${version}`}</DropdownMenuItem>}
        {readOnly ? (
          <div className="flex items-start gap-1.5 px-2 pb-1.5 text-xs text-muted-foreground">
            <Lock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
            <span>{demo ? 'Demo data: made-up work, not connected to GitHub, ClickUp, Linear or Google.' : 'Read-only: pm reads from GitHub, ClickUp, Linear and Google but changes nothing there.'}</span>
          </div>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function AppShell({ children, version, readOnly = false, demo = false, user, brand, foldedSections = [], attentionCount = 0 }) {
  const pathname = usePathname();
  // Which sections are folded away: saved with the person, so every browser and app of theirs shows the same.
  const [folded, setFolded] = useState(foldedSections);
  // The page rises in once, when the site first opens (SDC-253); moving between pages afterwards is not staged, so it never feels slow.
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setArriving(false), 1000);
    return () => clearTimeout(timer);
  }, []);
  async function toggleSection(id) {
    const before = folded;
    const next = before.includes(id) ? before.filter((name) => name !== id) : [...before, id];
    setFolded(next);
    try {
      await apiFetch('/preferences', { method: 'PATCH', body: { collapsed_sections: next } });
    } catch (error) {
      setFolded(before);
      toast.error('Could not save the sidebar', { description: error.message });
    }
  }
  // After Today. Greyed while nothing needs you.
  const workItems = [work[0], { ...attentionItem, count: attentionCount, quiet: !attentionCount }, ...work.slice(1)];
  if (barePaths.some((path) => pathname === path || pathname.startsWith(`${path}/`)) || !user) return <BrandProvider value={brand}>{children}</BrandProvider>;
  return (
    <BrandProvider value={brand}>
    {/* The first stop for the keyboard: jumps past the sidebar to the page. */}
    <a href="#content" className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md ring-2 ring-ring focus:not-sr-only focus:fixed focus:left-2 focus:top-2">Skip to content</a>
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader>
          <SidebarBrand brand={brand} />
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label="Main navigation">
            <NavGroup pathname={pathname} id="work" label="Focus" items={workItems} folded={folded.includes('work')} onToggle={toggleSection} />
            <NavGroup pathname={pathname} id="routine" label="Plan and Review" items={routine} folded={folded.includes('routine')} onToggle={toggleSection} />
            <NavGroup pathname={pathname} id="library" label="Browse" items={library} folded={folded.includes('library')} onToggle={toggleSection} />
            <NavGroup pathname={pathname} id="system" label="Connect" items={system} folded={folded.includes('system')} onToggle={toggleSection} />
          </nav>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem><SyncButton variant="sidebar" /></SidebarMenuItem>
            <SidebarMenuItem><AccountMenu user={user} version={version} readOnly={readOnly} demo={demo} /></SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset>
        <header className="flex h-16 shrink-0 items-center gap-2 px-4 transition-[height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
          <SidebarTrigger />
          <div className="ml-auto flex items-center gap-2">
            <SearchPalette />
          </div>
        </header>
        <div id="content" tabIndex={-1} className={`flex min-w-0 flex-1 flex-col gap-6 p-4 pt-0 outline-none md:p-6 md:pt-0${arriving ? ' motion-arrive' : ''}`}>{children}</div>
        <BrowserNotifications />
      </SidebarInset>
    </SidebarProvider>
    </BrandProvider>
  );
}
