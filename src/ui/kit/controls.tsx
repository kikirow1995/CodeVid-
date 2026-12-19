/** Buttons, chips, toggles, sliders, fields, badges, progress — the building blocks of every screen. */
import type { ComponentChildren, InputHTMLAttributes, JSX, Ref, TextareaHTMLAttributes } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { LucideIcon } from 'lucide-preact';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// ───────────── Button ─────────────

export interface ButtonProps extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, 'icon' | 'size'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: LucideIcon;
  /** Icon after the label. */
  iconEnd?: LucideIcon;
  loading?: boolean;
  block?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
}

export function Button({ variant = 'secondary', size = 'md', icon: Icon, iconEnd: IconEnd, loading, block, children, class: klass, className, disabled, type = 'button', ...rest }: ButtonProps) {
  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 20 : 18;
  return (
    <button
      type={type}
      class={cx('k-btn', `k-btn--${variant}`, size !== 'md' && `k-btn--${size}`, block && 'k-btn--block', klass as string, className as string)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span class="k-spinner" aria-hidden="true" /> : Icon ? <Icon size={iconSize} aria-hidden="true" /> : null}
      {children}
      {IconEnd && !loading ? <IconEnd size={iconSize} aria-hidden="true" /> : null}
    </button>
  );
}

export interface IconButtonProps extends Omit<JSX.HTMLAttributes<HTMLButtonElement>, 'icon' | 'size'> {
  icon: LucideIcon;
  /** Accessible label (also the tooltip). Required. */
  label: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  disabled?: boolean;
  pressed?: boolean;
}

export function IconButton({ icon: Icon, label, variant = 'ghost', size = 'md', loading, disabled, pressed, class: klass, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      class={cx('k-btn', 'k-btn--icon', `k-btn--${variant}`, size === 'sm' && 'k-btn--sm', klass as string)}
      aria-label={label}
      title={label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span class="k-spinner" aria-hidden="true" /> : <Icon size={size === 'sm' ? 16 : 20} aria-hidden="true" />}
    </button>
  );
}

// ───────────── Chips & segmented ─────────────

export interface ChipProps {
  children: ComponentChildren;
  selected?: boolean;
  icon?: LucideIcon;
  onClick?: () => void;
  title?: string;
  disabled?: boolean;
}

export function Chip({ children, selected, icon: Icon, onClick, title, disabled }: ChipProps) {
  if (!onClick) {
    return (
      <span class="k-chip k-chip--static" title={title}>
        {Icon && <Icon size={14} aria-hidden="true" />}
        {children}
      </span>
    );
  }
  return (
    <button type="button" class="k-chip" aria-pressed={!!selected} onClick={onClick} title={title} disabled={disabled}>
      {Icon && <Icon size={14} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function ChipRow({ children, wrap, label }: { children: ComponentChildren; wrap?: boolean; label?: string }) {
  return (
    <div class={cx('k-chip-row', wrap && 'k-chip-row--wrap')} role="group" aria-label={label}>
      {children}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: SegmentedOption<T>[]; value: T; onChange: (v: T) => void; label?: string }) {
  return (
    <div class="k-segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={16} aria-hidden="true" />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ───────────── Toggle & slider ─────────────

export function Toggle({ label, description, checked, onChange, disabled }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label class="k-toggle">
      <span class="k-toggle__text">
        <span class="k-toggle__label">{label}</span>
        {description && <span class="k-toggle__desc">{description}</span>}
      </span>
      <input
        type="checkbox"
        class="visually-hidden"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
      />
      <span class="k-toggle__switch" aria-hidden="true" />
    </label>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, format }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <label class="k-slider">
      <span class="k-slider__head">
        <span>{label}</span>
        <span class="k-slider__value">{format ? format(value) : value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onInput={(e) => onChange(Number((e.currentTarget as HTMLInputElement).value))} />
    </label>
  );
}

// ───────────── Fields ─────────────

export function Field({ label, help, error, children, htmlFor }: { label?: string; help?: ComponentChildren; error?: string; children: ComponentChildren; htmlFor?: string }) {
  return (
    <div class="k-field">
      {label && (
        <label class="k-field__label" for={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {error ? <div class="k-field__error">{error}</div> : help ? <div class="k-field__help">{help}</div> : null}
    </div>
  );
}

/** Native input attributes (maxLength, disabled, enterKeyHint, inputMode…) pass through to the element. */
export type TextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'ref'> & {
  value: string;
  onValue: (v: string) => void;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  /** Ref to the <input> element (function components don't receive `ref`). */
  inputRef?: Ref<HTMLInputElement>;
};

export function TextInput({ value, onValue, class: klass, inputRef, ...rest }: TextInputProps) {
  return <input ref={inputRef} class={cx('k-input', klass as string)} value={value} onInput={(e) => onValue((e.currentTarget as HTMLInputElement).value)} {...rest} />;
}

/** Native textarea attributes (maxLength, disabled, enterKeyHint, wrap…) pass through to the element. */
export type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'ref'> & {
  value: string;
  onValue: (v: string) => void;
  /** Grow with content up to this many px. Default 220. */
  maxHeight?: number;
  minRows?: number;
  placeholder?: string;
  /** Ref to the <textarea> element (function components don't receive `ref`). */
  inputRef?: Ref<HTMLTextAreaElement>;
};

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/** Auto-growing textarea. */
export function TextArea({ value, onValue, maxHeight = 220, minRows = 2, class: klass, inputRef, ...rest }: TextAreaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, maxHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value, maxHeight]);
  useLayoutEffect(() => {
    assignRef(inputRef, ref.current);
    return () => assignRef(inputRef, null);
  }, [inputRef]);
  return <textarea ref={ref} rows={minRows} class={cx('k-textarea', klass as string)} value={value} onInput={(e) => onValue((e.currentTarget as HTMLTextAreaElement).value)} {...rest} />;
}

export function Select<T extends string>({ value, options, onChange, id, disabled }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; id?: string; disabled?: boolean }) {
  return (
    <select class="k-select" id={id} value={value} disabled={disabled} onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// ───────────── Status ─────────────

export function Badge({ children, tone = 'neutral', icon: Icon }: { children: ComponentChildren; tone?: 'neutral' | 'accent' | 'teal' | 'warn' | 'danger' | 'success'; icon?: LucideIcon }) {
  return (
    <span class={cx('k-badge', tone !== 'neutral' && `k-badge--${tone}`)}>
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Spinner({ size, label = 'Loading' }: { size?: number; label?: string }) {
  return <span class="k-spinner" role="status" aria-label={label} style={size ? { width: size, height: size } : undefined} />;
}

/** value 0–1, or undefined for indeterminate. */
export function ProgressBar({ value, label }: { value?: number; label?: string }) {
  const pct = value === undefined ? undefined : Math.max(0, Math.min(1, value)) * 100;
  return (
    <div
      class={cx('k-progress', pct === undefined && 'k-progress--indeterminate')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct === undefined ? undefined : Math.round(pct)}
    >
      <span style={{ width: `${pct ?? 35}%` }} />
    </div>
  );
}

export function Skeleton({ width = '100%', height = 16, radius }: { width?: string | number; height?: string | number; radius?: number }) {
  return <div class="k-skeleton" style={{ width, height, borderRadius: radius }} aria-hidden="true" />;
}

export { cx };
