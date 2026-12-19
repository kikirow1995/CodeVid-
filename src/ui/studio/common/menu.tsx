/** Action menus as bottom sheets (phones have no hover menus): `await openMenu(items)` → chosen id. */
import type { LucideIcon } from 'lucide-preact';
import { openSheet } from '../../kit';
import './common.css';

export interface MenuItem<T extends string = string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  description?: string;
  danger?: boolean;
  disabled?: boolean;
}

export function openMenu<T extends string>(items: MenuItem<T>[], opts: { title?: string } = {}): Promise<T | null> {
  return openSheet<T | null>(
    (close) => (
      <div class="sd-menu" role="menu">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            role="menuitem"
            class={`sd-menu__item${it.danger ? ' sd-menu__item--danger' : ''}`}
            disabled={it.disabled}
            onClick={() => close(it.id)}
          >
            {it.icon && <it.icon size={20} aria-hidden="true" />}
            <span class="sd-menu__text">
              <span class="sd-menu__label">{it.label}</span>
              {it.description && <span class="sd-menu__desc">{it.description}</span>}
            </span>
          </button>
        ))}
      </div>
    ),
    { title: opts.title, dismissValue: null },
  );
}
