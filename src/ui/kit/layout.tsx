/** Layout primitives: Card, Section, List/ListItem, EmptyState, TopBar, Tabs. */
import type { ComponentChildren, JSX } from 'preact';
import type { LucideIcon } from 'lucide-preact';
import { ChevronLeft } from 'lucide-preact';
import { IconButton, cx } from './controls';

export function Card({ children, pad = true, onClick, class: klass, style, label }: { children: ComponentChildren; pad?: boolean; onClick?: () => void; class?: string; style?: JSX.CSSProperties; label?: string }) {
  if (onClick) {
    return (
      <button type="button" class={cx('k-card', pad && 'k-card--pad', 'k-card--interactive', klass)} style={{ textAlign: 'left', width: '100%', ...style }} onClick={onClick} aria-label={label}>
        {children}
      </button>
    );
  }
  return (
    <div class={cx('k-card', pad && 'k-card--pad', klass)} style={style}>
      {children}
    </div>
  );
}

export function Section({ title, children, action }: { title?: string; children: ComponentChildren; action?: ComponentChildren }) {
  return (
    <section class="k-section">
      {(title || action) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          {title && <h2 class="k-section__title">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function List({ children }: { children: ComponentChildren }) {
  return <div class="k-list">{children}</div>;
}

export interface ListItemProps {
  title: ComponentChildren;
  subtitle?: ComponentChildren;
  icon?: LucideIcon;
  /** Leading custom element (thumbnail) — overrides icon. */
  leading?: ComponentChildren;
  trailing?: ComponentChildren;
  onClick?: () => void;
}

export function ListItem({ title, subtitle, icon: Icon, leading, trailing, onClick }: ListItemProps) {
  const inner = (
    <>
      {leading ?? (Icon ? <Icon size={20} aria-hidden="true" style={{ color: 'var(--muted)', flex: 'none' }} /> : null)}
      <span class="k-list-item__main">
        <span class="k-list-item__title" style={{ display: 'block' }}>
          {title}
        </span>
        {subtitle && (
          <span class="k-list-item__sub" style={{ display: 'block' }}>
            {subtitle}
          </span>
        )}
      </span>
      {trailing}
    </>
  );
  return onClick ? (
    <button type="button" class="k-list-item" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div class="k-list-item">{inner}</div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ComponentChildren; action?: ComponentChildren }) {
  return (
    <div class="k-empty">
      {Icon && (
        <div class="k-empty__icon">
          <Icon size={28} aria-hidden="true" />
        </div>
      )}
      <div class="k-empty__title">{title}</div>
      {children && <div style={{ maxWidth: 360 }}>{children}</div>}
      {action}
    </div>
  );
}

export interface TopBarProps {
  title: ComponentChildren;
  subtitle?: ComponentChildren;
  /** Shows a back chevron when provided. */
  onBack?: () => void;
  /** Right-side actions (IconButtons). */
  actions?: ComponentChildren;
  /** Left-side element when there's no back button (e.g. logo). */
  leading?: ComponentChildren;
}

export function TopBar({ title, subtitle, onBack, actions, leading }: TopBarProps) {
  return (
    <header class="k-topbar">
      {onBack ? <IconButton icon={ChevronLeft} label="Back" onClick={onBack} /> : leading}
      <h1 class="k-topbar__title">
        {title}
        {subtitle && <span class="k-topbar__sub">{subtitle}</span>}
      </h1>
      {actions}
    </header>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  count?: number;
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: TabDef<T>[]; value: T; onChange: (id: T) => void; label?: string }) {
  return (
    <div class="k-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}>
          {t.icon && <t.icon size={16} aria-hidden="true" />}
          {t.label}
          {t.count ? <span class="k-tabs__count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
