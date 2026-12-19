/**
 * Per-frame reading of live params: validates whatever tweens/AI code left in the object,
 * clamps to the documented range and falls back to the default (warning once). Never throws,
 * never writes back (a tween owning the value must not be fought).
 */
import type { ActivePass } from './chain';
import { colorOr, type RGB } from './color';
import { COMMON_PARAMS, type ParamMeta } from './passes';
import type { WarnFn } from './warn';

const GRAY: RGB = [0.5, 0.5, 0.5];

export class ParamReader {
  constructor(private readonly warn: WarnFn) {}

  private meta(pass: ActivePass, key: string): ParamMeta | undefined {
    return pass.meta.params[key] ?? COMMON_PARAMS[key];
  }

  num(pass: ActivePass, key: string): number {
    const meta = this.meta(pass, key);
    const def = typeof meta?.def === 'number' ? meta.def : 0;
    let v = pass.params[key] as unknown;
    if (typeof v === 'boolean') v = v ? 1 : 0;
    else if (typeof v === 'string' && v.trim() !== '') v = Number(v);
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      if (v !== undefined) this.warn(`nan:${pass.name}.${key}`, `fx '${pass.name}': ${key} is ${String(pass.params[key])}, using ${def}`);
      return def;
    }
    if (meta?.min !== undefined && v < meta.min) return meta.min;
    if (meta?.max !== undefined && v > meta.max) return meta.max;
    return v;
  }

  color(pass: ActivePass, key: string): RGB {
    const meta = this.meta(pass, key);
    const fallback = colorOr(meta?.def, GRAY);
    const raw = pass.params[key];
    const parsed = colorOr(raw, fallback);
    if (parsed === fallback && raw !== meta?.def && raw !== undefined) {
      this.warn(`badcolor:${pass.name}.${key}`, `fx '${pass.name}': ${key}=${JSON.stringify(raw)} is not a CSS color`);
    }
    return parsed;
  }

  enabled(pass: ActivePass): boolean {
    const e = pass.params.enabled;
    return !(e === false || e === 0 || e === 'false');
  }

  /** Effective mix (0 when disabled). */
  mix(pass: ActivePass): number {
    return this.enabled(pass) ? this.num(pass, 'mix') : 0;
  }
}
