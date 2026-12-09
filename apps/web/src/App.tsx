import {
  Button,
  Masthead,
  MastheadBrand,
  MastheadContent,
  MastheadLogo,
  MastheadMain,
  MastheadToggle,
  Nav,
  NavItem,
  NavList,
  Page,
  PageSidebar,
  PageSidebarBody,
  PageToggleButton,
  Progress,
  ProgressSize,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
  Tooltip,
} from '@patternfly/react-core';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, FolderTree, History, LayoutDashboard, Menu, RefreshCw, ScanSearch, Server } from 'lucide-react';
import { Suspense, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { refreshStore, useIndexStatus, useLiveUpdates } from './api/hooks';
import { relTime, shortSha } from './lib/format';
import { ThemeToggle } from './theme/ThemeToggle';
import { ScopePicker } from './components/ScopePicker';
import { useScope, withScope } from './lib/scope';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/explore', label: 'Estate explorer', icon: FolderTree },
  { to: '/hosts', label: 'Hosts', icon: Server },
  { to: '/runs', label: 'Runs & history', icon: History },
  { to: '/facts', label: 'Fact lens', icon: ScanSearch },
];

function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill="var(--pf-t--color--teal--60)" />
      <path d="M9 8h14v4H13.5v3H21v4h-7.5v5H9z" fill="var(--pf-t--color--teal--10)" />
    </svg>
  );
}

function IndexIndicator() {
  const { data } = useIndexStatus();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const pct = data.commitsTotal ? Math.round((data.commitsIndexed / data.commitsTotal) * 100) : 100;
  const indexing = data.state === 'indexing' || data.state === 'syncing';
  return (
    <>
      {indexing && pct < 100 && (
        <ToolbarItem>
          <Tooltip content={`Indexing history: ${data.commitsIndexed} / ${data.commitsTotal} commits`}>
            <Progress className="fx-progress-accent" value={pct} size={ProgressSize.sm} aria-label="History index progress" style={{ inlineSize: '8rem' }} measureLocation="none" />
          </Tooltip>
        </ToolbarItem>
      )}
      <ToolbarItem>
        <Tooltip
          content={
            <div>
              <div>Store head {shortSha(data.head)}</div>
              <div>{data.commitsIndexed}/{data.commitsTotal} commits indexed</div>
              {data.lastFetch && <div>Fetched {relTime(data.lastFetch)}</div>}
              {data.lastError && <div>Error: {data.lastError}</div>}
            </div>
          }
        >
          <Button
            variant="plain"
            aria-label="Fetch latest facts from the store"
            isDisabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await refreshStore(qc);
              } finally {
                setBusy(false);
              }
            }}
            icon={<RefreshCw size={18} aria-hidden className={busy ? 'fx-spin' : undefined} />}
          />
        </Tooltip>
      </ToolbarItem>
      {data.state === 'error' && (
        <ToolbarItem>
          <Activity size={18} color="var(--pf-t--global--color--status--danger--default)" aria-label={`Store error: ${data.lastError}`} />
        </ToolbarItem>
      )}
    </>
  );
}

export function App() {
  useLiveUpdates();
  const loc = useLocation();
  // Navigation keeps the Organization/Inventory filter.
  const scope = useScope();

  // PatternFly only applies pf-m-expanded below the xl breakpoint when isMobile
  // is true. That flag comes from Page's resize observer, which requires
  // isManagedSidebar — without it the nav stays translateX(-100%) / opacity 0.
  const masthead = (
    <Masthead>
      <MastheadMain>
        <MastheadToggle>
          <PageToggleButton isHamburgerButton={false} variant="plain" aria-label="Toggle navigation">
            <Menu size={20} aria-hidden />
          </PageToggleButton>
        </MastheadToggle>
        <MastheadBrand>
          <MastheadLogo component={(p: object) => <NavLink to={withScope('/', scope)} {...p} />}>
            <span className="fx-logo">
              <Logo /> Factotum <small>estate facts &amp; drift</small>
            </span>
          </MastheadLogo>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <Toolbar isFullHeight isStatic>
          <ToolbarContent>
            <ToolbarGroup>
              <ToolbarItem>
                <ScopePicker />
              </ToolbarItem>
            </ToolbarGroup>
            <ToolbarGroup align={{ default: 'alignEnd' }} gap={{ default: 'gapSm' }}>
              <IndexIndicator />
              <ToolbarItem>
                <ThemeToggle />
              </ToolbarItem>
            </ToolbarGroup>
          </ToolbarContent>
        </Toolbar>
      </MastheadContent>
    </Masthead>
  );

  const sidebar = (
    <PageSidebar>
      <PageSidebarBody>
        <Nav aria-label="Primary">
          <NavList>
            {NAV.map((n) => {
              const active = n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to);
              return (
                <NavItem
                  key={n.to}
                  to={n.to}
                  isActive={active}
                  icon={<n.icon size={16} aria-hidden />}
                  component={(p: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
                    <NavLink {...p} to={withScope(n.to, scope)} end={n.end} viewTransition className={p.className} />
                  )}
                >
                  {n.label}
                </NavItem>
              );
            })}
          </NavList>
        </Nav>
      </PageSidebarBody>
    </PageSidebar>
  );

  return (
    <Page masthead={masthead} sidebar={sidebar} isManagedSidebar mainContainerId="fx-main">
      <div className="fx-main">
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </div>
    </Page>
  );
}
