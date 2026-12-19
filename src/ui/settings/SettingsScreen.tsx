/**
 * Settings: one scrolling page of grouped sections with a sticky jump bar. Deep links
 * (#/settings/models …) scroll to their section; the bar follows the section in view.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Route } from '../../app/state';
import { cx } from '../kit';
import { tick } from '../shell/guard';
import { navigate } from '../shell/navigation';
import { prefersReducedMotion } from '../shell/platform';
import { sectionDomId, type SectionId } from './parts';
import { AboutSection } from './sections/AboutSection';
import { InterfaceSection, LearningSection, QualitySection } from './sections/BehaviourSections';
import { ConnectionSection } from './sections/ConnectionSection';
import { DefaultsSection } from './sections/DefaultsSection';
import { ModelsSection } from './sections/ModelsSection';
import { ProvidersSection } from './sections/ProvidersSection';
import { StorageSection } from './sections/StorageSection';
import './settings.css';

export type SettingsRouteSection = NonNullable<Extract<Route, { name: 'settings' }>['section']>;

interface NavEntry {
  id: SectionId;
  label: string;
  /** Has its own route (others are reachable by scrolling only). */
  route?: SettingsRouteSection;
}

export const SETTINGS_NAV: readonly NavEntry[] = [
  { id: 'connection', label: 'Connection', route: 'connection' },
  { id: 'models', label: 'Models', route: 'models' },
  { id: 'providers', label: 'Media', route: 'providers' },
  { id: 'learning', label: 'Learning', route: 'learning' },
  { id: 'quality', label: 'Quality', route: 'quality' },
  { id: 'interface', label: 'Interface', route: 'interface' },
  { id: 'defaults', label: 'Defaults', route: 'defaults' },
  { id: 'storage', label: 'Storage', route: 'storage' },
  { id: 'about', label: 'About', route: 'about' },
];

/** Ignore the scroll spy while a jump animates past other sections. */
const JUMP_LOCK_MS = 700;

function scrollToSection(id: SectionId, smooth: boolean): void {
  const el = document.getElementById(sectionDomId(id));
  el?.scrollIntoView({ block: 'start', behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' });
}

export function SettingsScreen({ section }: { section?: SettingsRouteSection }) {
  const [active, setActive] = useState<SectionId>(section ?? 'connection');
  const ownNavigation = useRef<SettingsRouteSection | null>(null);
  const lockUntil = useRef(0);
  const nav = useRef<HTMLElement>(null);

  // Deep links and in-app links ("Settings → Storage") land on their section.
  useEffect(() => {
    if (!section) return;
    if (ownNavigation.current === section) {
      ownNavigation.current = null;
      return;
    }
    lockUntil.current = Date.now() + JUMP_LOCK_MS;
    setActive(section);
    scrollToSection(section, false);
  }, [section]);

  // Scroll spy: the first section crossing the band under the jump bar is "active".
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set((e.target as HTMLElement).dataset.section ?? '', e.isIntersecting);
        if (Date.now() < lockUntil.current) return;
        const first = SETTINGS_NAV.find((n) => seen.get(n.id));
        if (first) setActive(first.id);
      },
      { rootMargin: '-120px 0px -55% 0px' },
    );
    for (const n of SETTINGS_NAV) {
      const el = document.getElementById(sectionDomId(n.id));
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, []);

  // Keep the active chip in view inside the jump bar.
  useEffect(() => {
    const bar = nav.current;
    const chip = bar?.querySelector<HTMLElement>(`[data-target="${active}"]`);
    if (!bar || !chip || bar.scrollWidth <= bar.clientWidth) return;
    const left = chip.offsetLeft - (bar.clientWidth - chip.offsetWidth) / 2;
    bar.scrollTo({ left: Math.max(0, left), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [active]);

  const jump = (entry: NavEntry) => {
    tick('light');
    lockUntil.current = Date.now() + JUMP_LOCK_MS;
    setActive(entry.id);
    scrollToSection(entry.id, true);
    // Keep the address in step so reload / share lands here too.
    if (entry.route) {
      if (entry.route !== section) {
        ownNavigation.current = entry.route;
        navigate({ name: 'settings', section: entry.route }, { replace: true });
      }
    } else if (section) {
      navigate({ name: 'settings' }, { replace: true });
    }
  };

  return (
    <div class="st-screen">
      <header class="st-head">
        <h1 class="st-title">Settings</h1>
        <nav class="st-nav" ref={nav} aria-label="Settings sections">
          {SETTINGS_NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              class={cx('st-nav__tab', active === n.id && 'st-nav__tab--on')}
              data-target={n.id}
              aria-current={active === n.id ? 'location' : undefined}
              onClick={() => jump(n)}
            >
              {n.label}
            </button>
          ))}
        </nav>
      </header>
      <main class="st-main">
        <ConnectionSection />
        <ModelsSection />
        <ProvidersSection />
        <LearningSection />
        <QualitySection />
        <InterfaceSection />
        <DefaultsSection />
        <StorageSection />
        <AboutSection />
      </main>
    </div>
  );
}
