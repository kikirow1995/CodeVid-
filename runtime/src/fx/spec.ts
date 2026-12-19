/**
 * FxPassSpec normalization. Accepts what AI-written code tends to produce — wrong case,
 * common synonyms ('glow', 'filmGrain', { intensity } instead of { strength }), numeric
 * strings, booleans — maps it onto the documented params and warns once about the rest.
 */
import type { FxName } from '../api';
import { AMOUNT_ALIASES, COMMON_PARAMS, FX_NAMES, PASSES, SIZE_ALIASES, resolveFxName, type ParamValue } from './passes';
import { didYouMean, type WarnFn } from './warn';

export interface NormalizedSpec {
  name: FxName;
  /** Documented param keys only (aliases already mapped). */
  overrides: Record<string, ParamValue>;
  /** Chain position override. */
  order?: number;
}

function mapKey(name: FxName, key: string): string | undefined {
  const meta = PASSES[name];
  if (key in meta.params || key in COMMON_PARAMS) return key;
  const lower = key.toLowerCase();
  for (const k of Object.keys(meta.params)) if (k.toLowerCase() === lower) return k;
  if (lower === 'colour') return 'color' in meta.params ? 'color' : undefined;
  if (lower === 'opacity' || lower === 'alpha') return 'mix';
  if (AMOUNT_ALIASES.includes(key)) return meta.amountParam;
  if (SIZE_ALIASES.includes(key)) return Object.keys(meta.params).find((k) => SIZE_ALIASES.includes(k));
  if (lower === 'enable' || lower === 'on' || lower === 'active') return 'enabled';
  return undefined;
}

function coerce(name: FxName, key: string, value: unknown, warn: WarnFn): ParamValue | undefined {
  const meta = PASSES[name].params[key] ?? COMMON_PARAMS[key];
  if (typeof value === 'boolean') return key === 'enabled' ? value : value ? 1 : 0;
  if (meta?.kind === 'color') {
    if (typeof value === 'string' || typeof value === 'number') return value;
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  } else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  warn(`badval:${name}.${key}`, `fx '${name}': ignoring ${key}=${JSON.stringify(value)} (expected ${meta?.kind === 'color' ? 'a CSS color' : 'a number'})`);
  return undefined;
}

/** Normalize one spec; returns null (after warning once) when it cannot be used. */
export function normalizeSpec(spec: unknown, warn: WarnFn): NormalizedSpec | null {
  let rawName: unknown;
  let fields: Record<string, unknown> | null = null;
  if (typeof spec === 'string') rawName = spec;
  else if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
    fields = spec as Record<string, unknown>;
    rawName = fields.name ?? fields.type ?? fields.fx ?? fields.pass;
  } else {
    warn(`badspec:${typeof spec}`, `fx: ignoring pass spec ${JSON.stringify(spec)} (use a name like 'bloom' or { name: 'bloom', strength: 0.8 })`);
    return null;
  }
  const name = resolveFxName(rawName);
  if (!name) {
    warn(`unknown:${String(rawName)}`, `fx: unknown pass '${String(rawName)}'${didYouMean(rawName, FX_NAMES)} — available: ${FX_NAMES.join(', ')}`);
    return null;
  }
  const overrides: Record<string, ParamValue> = {};
  let order: number | undefined;
  if (fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'name' || key === 'type' || key === 'fx' || key === 'pass') continue;
      if (key === 'order') {
        if (typeof value === 'number' && Number.isFinite(value)) order = value;
        continue;
      }
      const mapped = mapKey(name, key);
      if (!mapped) {
        const known = [...Object.keys(PASSES[name].params), 'mix', 'enabled'];
        warn(`unknownparam:${name}.${key}`, `fx '${name}': unknown param '${key}'${didYouMean(key, known)} — params: ${known.join(', ')}`);
        continue;
      }
      const v = coerce(name, mapped, value, warn);
      if (v !== undefined) overrides[mapped] = v;
    }
  }
  return { name, overrides, order };
}
