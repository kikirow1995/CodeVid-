/**
 * The app frame: boot splash → fatal error | routed screen (+ tab bar on tab routes) + floating dock
 * (update / install / offline / active runs) + toasts.
 */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { appError, appReady, currentProject, route, type Route } from '../../app/state';
import { closeAllSheets, cx } from '../kit';
import { OnboardingScreen } from '../onboarding/OnboardingScreen';
import { ProjectsScreen } from '../projects/ProjectsScreen';
import { SettingsScreen } from '../settings/SettingsScreen';
import { ShortcutsScreen } from '../shortcuts/ShortcutsScreen';
import { StudioScreen } from '../studio/StudioScreen';
import { ActiveRunsPill } from './ActiveRunsPill';
import { BootSplash } from './BootSplash';
import { bootFailure } from './boot';
import { FatalScreen } from './FatalScreen';
import { InstallHint } from './InstallHint';
import { documentTitleFor, isTabRoute, routeKey } from './navigation';
import { OfflineBanner } from './OfflineBanner';
import { trackPendingShortcuts } from './pending-shortcuts';
import { TabBar } from './TabBar';
import { ToastHost } from './ToastHost';
import { UpdateBanner } from './UpdateBanner';
import { installViewportTracking, keyboardOpen } from './viewport';
import './shell.css';

export function Shell() {
  useEffect(() => installViewportTracking(), []);
  const ready = appReady.value;
  useEffect(() => (ready ? trackPendingShortcuts() : undefined), [ready]);

  const fatal = appError.value ?? bootFailure.value;
  if (fatal) return <FatalScreen message={fatal} />;
  if (!ready) return <BootSplash />;
  return <Frame route={route.value} />;
}

function Frame({ route: r }: { route: Route }) {
  const tabs = isTabRoute(r);
  const key = routeKey(r);
  useScrollMemory(key);
  useDocumentTitle(r);

  // Imperative sheets belong to the screen that opened them.
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current !== key) void closeAllSheets();
    lastKey.current = key;
  }, [key]);

  return (
    <div class={cx('sh-app', tabs ? 'sh-app--tabs' : 'sh-app--full')}>
      <div key={key} class={cx('sh-screen', tabs ? 'sh-screen--tab' : 'sh-screen--push')}>
        <Screen route={r} />
      </div>
      {tabs && <TabBar active={r.name} />}
      <Dock route={r} placement={tabs ? 'bottom' : 'top'} />
      <ToastHost placement={tabs ? 'bottom' : 'top'} />
    </div>
  );
}

function Screen({ route: r }: { route: Route }) {
  switch (r.name) {
    case 'onboarding':
      return <OnboardingScreen />;
    case 'projects':
      return <ProjectsScreen />;
    case 'studio':
      return <StudioScreen projectId={r.projectId} />;
    case 'shortcuts':
      return <ShortcutsScreen />;
    case 'settings':
      return <SettingsScreen section={r.section} />;
  }
}

/** Persistent floating items. Measured so screens can pad their bottom (tab routes). */
function Dock({ route: r, placement }: { route: Route; placement: 'top' | 'bottom' }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const set = () => {
      const h = placement === 'bottom' ? Math.round(el.offsetHeight) : 0;
      root.style.setProperty('--sh-dock-h', `${h > 0 ? h + 8 : 0}px`);
    };
    const ro = new ResizeObserver(set);
    ro.observe(el);
    set();
    return () => {
      ro.disconnect();
      root.style.setProperty('--sh-dock-h', '0px');
    };
  }, [placement]);

  const typing = keyboardOpen.value;
  const full = placement === 'top';
  return (
    <div ref={ref} class={cx('sh-dock', `sh-dock--${placement}`)}>
      {!full && !typing && <UpdateBanner />}
      {r.name === 'projects' && !typing && <InstallHint />}
      {!typing && <OfflineBanner transient={full} />}
      {r.name !== 'onboarding' && !typing && <ActiveRunsPill />}
    </div>
  );
}

function useScrollMemory(key: string) {
  const positions = useRef(new Map<string, number>());
  const current = useRef(key);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        positions.current.set(current.current, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  useLayoutEffect(() => {
    current.current = key;
    window.scrollTo(0, positions.current.get(key) ?? 0);
  }, [key]);
}

function useDocumentTitle(r: Route) {
  const projectTitle = r.name === 'studio' && currentProject.value?.id === r.projectId ? currentProject.value.title : undefined;
  useEffect(() => {
    document.title = documentTitleFor(r, projectTitle);
  }, [r.name, projectTitle]);
}
