import type { Settings } from '../types';

/** Default settings for a fresh install. Bump `version` and migrate in storage if the shape changes. */
export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  connection: {
    mode: 'api',
  },
  run: {
    model: 'auto',
    effort: 'auto',
    agents: 'auto',
    allowPremium: false,
    refusalFallback: true,
  },
  providers: {
    keys: {},
    preferred: {},
    models: {},
  },
  learning: {
    autoLearn: true,
    requireApproval: false,
  },
  qa: {
    visualCheck: true,
    maxFixRounds: 2,
  },
  ui: {
    showThinking: true,
    haptics: true,
    keepAwake: true,
  },
  defaults: {
    kind: 'auto',
    style: 'auto',
    aspect: '16:9',
    durationSec: 15,
  },
  onboarded: false,
};

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Deep-merge a partial into a base (arrays and non-plain values replace). Returns a new object. */
export function mergeDeep<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (!patch) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue;
    const current = out[key];
    out[key] = isPlainObject(current) && isPlainObject(value) ? mergeDeep(current, value) : value;
  }
  return out as T;
}

/** Settings from storage may come from an older build: fill every missing field from the defaults. */
export function normalizeSettings(stored: unknown): Settings {
  if (!isPlainObject(stored)) return DEFAULT_SETTINGS;
  return mergeDeep(DEFAULT_SETTINGS, stored as DeepPartial<Settings>);
}
