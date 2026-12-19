/** Bottom tab bar: Projects · Create (quick-create sheet) · Shortcuts (inbox badge) · Settings. */
import type { LucideIcon } from 'lucide-preact';
import { LayoutGrid, Plus, Settings as SettingsIcon, Zap } from 'lucide-preact';
import { cx } from '../kit';
import { openQuickCreate } from '../projects/QuickCreateSheet';
import { prefersReducedMotion } from './platform';
import { badgeText, pendingShortcutCount } from './pending-shortcuts';
import { keyboardOpen } from './viewport';
import { navigate, type TabName } from './navigation';
import { tick } from './guard';

interface TabDef {
  name: TabName;
  label: string;
  icon: LucideIcon;
}

const PROJECTS: TabDef = { name: 'projects', label: 'Projects', icon: LayoutGrid };
const SHORTCUTS: TabDef = { name: 'shortcuts', label: 'Shortcuts', icon: Zap };
const SETTINGS: TabDef = { name: 'settings', label: 'Settings', icon: SettingsIcon };

export function TabBar({ active }: { active: TabName }) {
  const pending = pendingShortcutCount.value;
  const hidden = keyboardOpen.value;

  const go = (name: TabName) => {
    tick('light');
    if (name === active) {
      // Native convention: tapping the current tab scrolls back to the top.
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    navigate({ name });
  };

  const tab = (t: TabDef, badge?: number) => {
    const current = t.name === active;
    const Icon = t.icon;
    return (
      <button
        type="button"
        class={cx('sh-tab', current && 'sh-tab--active')}
        aria-current={current ? 'page' : undefined}
        aria-label={badge ? `${t.label}, ${badge} waiting for review` : t.label}
        onClick={() => go(t.name)}
      >
        <span class="sh-tab__icon">
          <Icon size={22} strokeWidth={current ? 2.4 : 2} aria-hidden="true" />
          {badge ? (
            <span class="sh-tab__badge" aria-hidden="true">
              {badgeText(badge)}
            </span>
          ) : null}
        </span>
        <span class="sh-tab__label">{t.label}</span>
      </button>
    );
  };

  return (
    <nav class={cx('sh-tabbar', hidden && 'sh-tabbar--hidden')} aria-label="Main" aria-hidden={hidden || undefined} inert={hidden || undefined}>
      <div class="sh-tabbar__inner">
        {tab(PROJECTS)}
        <button
          type="button"
          class="sh-tab sh-tab--create"
          aria-label="Create a new project"
          onClick={() => {
            tick('medium');
            void openQuickCreate();
          }}
        >
          <span class="sh-create__pill">
            <Plus size={24} strokeWidth={2.6} aria-hidden="true" />
          </span>
          <span class="sh-tab__label">Create</span>
        </button>
        {tab(SHORTCUTS, pending)}
        {tab(SETTINGS)}
      </div>
    </nav>
  );
}
