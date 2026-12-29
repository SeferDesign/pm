'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Bell, Bot, CalendarCheck, CalendarDays, ChevronsUpDown, FolderKanban, Gauge, ListTodo, LogOut, NotebookPen, Plug, RefreshCw, UserRound, Users, Lock } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { isDevelopmentBuild, releaseCheckResult } from '../lib/release.js';
import {
  CommandPaletteTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroups,
  DropdownMenuTrigger,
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  ColorDot,
  ContentSheet,
  useListKeys,
  useSidebar
} from '@seferdesign/ui';
import { BrandLockup, BrandProvider } from './Brand.js';
import SearchPalette from './SearchPalette.js';
import DecisionsAhead from './DecisionsAhead.js';
import BrowserNotifications from './BrowserNotifications.js';
import ScopeWatcher from './ScopeWatcher.js';
import SyncButton from './SyncButton.js';
import { planTask, useTaskDrop } from '../lib/drag.js';
import { sawPage } from '../lib/history.js';
import { useFindKeys } from '../lib/find-keys.js';
import { clientColor, today } from '../lib/format.js';

// Needs Me follows Today and is always there: greyed (and still a link) while nothing needs you (agents, pull requests, reviews, overdue tasks and the like).
const attentionItem = { href: '/attention', label: 'Needs Me', icon: Bell, iconColor: 'text-muted-foreground' };

// What you do now, what is coming, and every task. Plan is reached from Today, Week from Plan, and In Progress is a choice of the
// Tasks filters (⌘K still opens all three).
const focus = [
  { href: '/', label: 'Today', icon: CalendarCheck, iconColor: 'text-muted-foreground' },
  { href: '/upcoming', label: 'Upcoming', icon: CalendarDays, iconColor: 'text-muted-foreground' },
  { href: '/tasks', label: 'Tasks', icon: ListTodo, iconColor: 'text-muted-foreground', also: ['/in-progress'] }
];

const work = [
  { href: '/clients', label: 'Clients', icon: Users, iconColor: 'text-muted-foreground' },
  { href: '/projects', label: 'Projects', icon: FolderKanban, iconColor: 'text-muted-foreground' },
  { href: '/notes', label: 'Notes', icon: NotebookPen, iconColor: 'text-muted-foreground' }
];

// Settings pages, in the account menu: where tasks come from and who pm reads them as (Sources), and what the agents did and cost.
const settingsPages = [
  { href: '/connections/sources', label: 'Sources', icon: Plug, also: ['/connections/accounts'] },
  { href: '/agents', label: 'Agent Runs', icon: Bot },
  { href: '/usage', label: 'Usage', icon: Gauge }
];

function NavItem({ pathname, item, views: all = [] }) {
  const { setOpenMobile, state, isMobile } = useSidebar();
  // A view hidden while empty is still listed on its own page.
  const views = all.filter((view) => !view.empty || pathname === `/tasks/views/${view.id}`);
  const router = useRouter();
  // A task dropped on Today is planned for today.
  const drop = useTaskDrop(item.href === '/' ? (task) => planTask(task, today(), () => router.refresh()) : null);
  // On a saved view's page its own line is the one selected; shrunk to icons there are no such lines, so the page's icon is.
  const onView = views.some((view) => pathname === `/tasks/views/${view.id}`) && (isMobile || state !== 'collapsed');
  const active = !onView && (item.href === '/' ? pathname === '/' : [item.href, ...(item.also || [])].some((href) => pathname === href || pathname.startsWith(`${href}/`)));
  return (
    <SidebarMenuItem {...drop} className={item.href === '/' ? 'drop-target' : undefined}>
      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
        <Link href={item.href} aria-current={active ? 'page' : undefined} onClick={() => setOpenMobile(false)} className={item.quiet && !active ? 'opacity-50' : undefined}>
          <item.icon className={active && item.iconColor === 'text-muted-foreground' ? 'text-foreground' : item.quiet ? 'text-muted-foreground' : item.iconColor} {...item.iconProps} />
          <span>{item.label}</span>
          {item.count ? <span className="ml-auto px-1 text-xs text-subtle-foreground tabular-nums group-data-[collapsible=icon]:hidden" aria-label={`${item.count} need${item.count === 1 ? 's' : ''} you`}>{item.count}</span> : null}
        </Link>
      </SidebarMenuButton>
      {/* Names only, on a guide line, so each starts where the page's name does (as Biz's sub pages), and quieter than the pages. */}
      {views.length ? (
        <SidebarMenuSub aria-label="Saved views">
          {views.map((view) => {
            const href = `/tasks/views/${view.id}`;
            return (
              <SidebarMenuSubItem key={view.id}>
                <SidebarMenuSubButton asChild isActive={pathname === href} className="text-[13px] text-muted-foreground">
                  <Link href={href} aria-current={pathname === href ? 'page' : undefined} onClick={() => setOpenMobile(false)}>
                    <span>{view.name}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      ) : null}
    </SidebarMenuItem>
  );
}

/** The projects pinned from their page or their row, one click away. */
function PinnedProjects({ pathname, projects }) {
  const { setOpenMobile } = useSidebar();
  if (!projects.length) return null;
  return (
    <SidebarGroup aria-label="Pinned projects" role="group">
      <SidebarGroupContent>
        <SidebarMenu>
          {projects.map((project) => {
            const href = `/projects/${project.id}`;
            return (
              <SidebarMenuItem key={project.id}>
                <SidebarMenuButton asChild isActive={pathname === href} tooltip={project.name}>
                  <Link href={href} aria-current={pathname === href ? 'page' : undefined} onClick={() => setOpenMobile(false)}>
                    <span className="flex size-4 shrink-0 items-center justify-center"><ColorDot color={clientColor(project)} className="size-2" /></span>
                    <span>{project.name}</span>
                    {project.count ? <span className="ml-auto px-1 text-xs text-subtle-foreground tabular-nums group-data-[collapsible=icon]:hidden" aria-label={`${project.count} need${project.count === 1 ? 's' : ''} you`}>{project.count}</span> : null}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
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
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const onSettingsPage = settingsPages.some(({ href, also = [] }) => [href, ...also].some((path) => pathname === path || pathname.startsWith(`${path}/`)));
  async function signOut() {
    try { await apiFetch('/auth/logout', { method: 'POST' }); } catch { /* the cookie is cleared by the redirect below anyway */ }
    router.replace('/login');
    router.refresh();
  }
  const [checking, setChecking] = useState(false);
  // The release is named only when a newer one is out (a development build always says what it is).
  const [newer, setNewer] = useState(null);
  useEffect(() => {
    if (isDevelopmentBuild(version)) return;
    apiFetch('/pulse').then((found) => { if (releaseCheckResult(version, found?.latest_release) === 'behind') setNewer(found.latest_release.version); }, () => {});
  }, [version, pathname]);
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
        <SidebarMenuButton size="lg" tooltip={name} isActive={onSettingsPage} className="group-data-[collapsible=icon]:p-0!">
          <UserRound aria-hidden="true" />
          <span className="grid min-w-0 flex-1 text-left leading-tight">
            <span className="truncate text-sm font-medium">{name}</span>
            {name !== user.email ? <span className="truncate text-xs text-muted-foreground">{user.email}</span> : null}
          </span>
          <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
        <DropdownMenuGroups groups={[
          settingsPages.map((page) => <DropdownMenuItem key={page.href} asChild><Link href={page.href} onClick={() => setOpenMobile(false)}><page.icon aria-hidden="true" /> {page.label}</Link></DropdownMenuItem>),
          [
            <DropdownMenuItem key="account" asChild><Link href="/settings/account"><UserRound aria-hidden="true" /> Settings</Link></DropdownMenuItem>,
            <DropdownMenuItem key="out" onSelect={signOut}><LogOut aria-hidden="true" /> Sign Out</DropdownMenuItem>
          ],
          [
            isDevelopmentBuild(version)
              ? <div key="release" className="px-2 py-1.5 text-xs text-muted-foreground">{`Dev build ${version.replace(/^dev-?/, '')}`.trim()}</div>
              : newer ? <DropdownMenuItem key="release" onSelect={checkForUpdate} className="text-xs text-muted-foreground" title={`Running ${version}`}><RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} /> {checking ? 'Updating…' : `Update to ${newer}`}</DropdownMenuItem> : null,
            readOnly ? (
              <div key="readonly" className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground" title={demo ? 'Made-up work, not connected to any source' : 'pm reads from your sources but changes nothing there'}>
                <Lock className="size-3 shrink-0" aria-hidden="true" />
                <span>{demo ? 'Demo data' : 'Read-only'}</span>
              </div>
            ) : null
          ]
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function AppShell({ children, version, readOnly = false, demo = false, user, brand, savedViews = [], pinned = [], attentionCount = 0 }) {
  const pathname = usePathname();
  // ↑ and ↓ move through any page's rows, and Return opens one.
  const listRef = useListKeys();
  useFindKeys();
  useEffect(() => { sawPage(pathname); }, [pathname]);
  // The page rises in once, when the site first opens (SDC-253); moving between pages afterwards is not staged, so it never feels slow.
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setArriving(false), 1000);
    return () => clearTimeout(timer);
  }, []);
  // After Today. Greyed while nothing needs you.
  const focusItems = [focus[0], { ...attentionItem, count: attentionCount, quiet: !attentionCount }, ...focus.slice(1)];
  if (barePaths.some((path) => pathname === path || pathname.startsWith(`${path}/`)) || !user) return <BrandProvider value={brand}>{children}</BrandProvider>;
  return (
    <BrandProvider value={brand}>
    {/* The first stop for the keyboard: jumps past the sidebar to the page. */}
    <a href="#content" className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium shadow-md ring-2 ring-ring focus:not-sr-only focus:fixed focus:left-2 focus:top-2">Skip to content</a>
    <SidebarProvider style={{ '--sidebar-width': '15.25rem' }}>
      <SearchPalette>
      <Sidebar collapsible="icon" variant="chrome">
        <SidebarHeader>
          <SidebarBrand brand={brand} />
          <CommandPaletteTrigger />
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label="Main navigation">
            <SidebarGroup>
              <SidebarGroupContent><SidebarMenu>{focusItems.map((item) => <NavItem key={item.href} pathname={pathname} item={item} views={item.href === '/tasks' ? savedViews : undefined} />)}</SidebarMenu></SidebarGroupContent>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Library</SidebarGroupLabel>
              <SidebarGroupContent><SidebarMenu>{work.map((item) => <NavItem key={item.href} pathname={pathname} item={item} />)}</SidebarMenu></SidebarGroupContent>
            </SidebarGroup>
            <PinnedProjects pathname={pathname} projects={pinned} />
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
      <SidebarInset className="bg-chrome">
        {/* A phone opens the sidebar from here; wide, only one shrunk to icons needs the button (⌘B does the same). */}
        <header className="flex h-12 shrink-0 items-center gap-2 bg-background px-4 md:hidden md:bg-chrome md:px-2 md:group-has-data-[collapsible=icon]/sidebar-wrapper:flex md:group-has-data-[collapsible=icon]/sidebar-wrapper:h-10">
          <SidebarTrigger />
        </header>
        <ContentSheet data-calm id="content" ref={listRef} tabIndex={-1} className={`min-w-0 gap-6 p-4 outline-none md:p-6${arriving ? ' motion-arrive' : ''}`}>{children}</ContentSheet>
        <BrowserNotifications />
        <DecisionsAhead count={attentionCount} />
        <ScopeWatcher />
      </SidebarInset>
      </SearchPalette>
    </SidebarProvider>
    </BrandProvider>
  );
}
