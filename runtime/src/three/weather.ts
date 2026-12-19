/**
 * Weather = atmosphere modifiers (gloom, clouds, fog) + particle systems (rain/snow) + wind +
 * lightning. Changes fade over FADE seconds; the whole state is a pure function of clock
 * time over the list of changes (a timeline), so seeking, fast-forward and loop restarts
 * replay identically. Lightning strikes come from a hashed schedule (seeded, no RNG state).
 */
import { Color } from 'three';
import type { Atmosphere } from './atmosphere';
import type { WorldCtx } from './context';
import { createParticles, type ParticleSystem } from './particles';
import { hash01, hashString, smoothstep } from './util';

export const WEATHER_KINDS = ['clear', 'rain', 'snow', 'fog', 'storm'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

/** Seconds a weather change takes to blend in. */
const FADE = 2.5;

interface WeatherState {
  gloom: number;
  clouds: number;
  fog: number;
  tint: Color;
  wind: number;
  rain: number;
  heavy: number;
  snow: number;
  lightning: number;
}

const SPECS: Record<WeatherKind, Omit<WeatherState, 'tint'> & { tint: string }> = {
  clear: { gloom: 0, clouds: 0, fog: 0, tint: '#8a939e', wind: 1, rain: 0, heavy: 0, snow: 0, lightning: 0 },
  rain: { gloom: 0.62, clouds: 0.85, fog: 0.006, tint: '#7d8794', wind: 1.6, rain: 1, heavy: 0, snow: 0, lightning: 0 },
  snow: { gloom: 0.36, clouds: 0.7, fog: 0.01, tint: '#c3cad3', wind: 0.8, rain: 0, heavy: 0, snow: 1, lightning: 0 },
  fog: { gloom: 0.3, clouds: 0.45, fog: 0.03, tint: '#aeb6bf', wind: 0.5, rain: 0, heavy: 0, snow: 0, lightning: 0 },
  storm: { gloom: 0.95, clouds: 1, fog: 0.01, tint: '#5f6873', wind: 3, rain: 1, heavy: 1, snow: 0, lightning: 1 },
};

function stateOf(kind: WeatherKind): WeatherState {
  const s = SPECS[kind];
  return { ...s, tint: new Color(s.tint) };
}

function mixState(a: WeatherState, b: WeatherState, p: number, out: WeatherState): WeatherState {
  const m = (x: number, y: number): number => x + (y - x) * p;
  out.gloom = m(a.gloom, b.gloom);
  out.clouds = m(a.clouds, b.clouds);
  out.fog = m(a.fog, b.fog);
  out.tint.copy(a.tint).lerp(b.tint, p);
  out.wind = m(a.wind, b.wind);
  out.rain = m(a.rain, b.rain);
  out.heavy = m(a.heavy, b.heavy);
  out.snow = m(a.snow, b.snow);
  out.lightning = m(a.lightning, b.lightning);
  return out;
}

interface Change {
  t0: number;
  kind: WeatherKind;
  instant: boolean;
  /** State at t0 (where this change blends from). */
  from: WeatherState;
  to: WeatherState;
}

export class WeatherController {
  private changes: Change[] = [];
  private readonly cur = stateOf('clear');
  private readonly systems: Partial<Record<'rain' | 'heavy' | 'snow', ParticleSystem>> = {};
  private readonly seed: number;

  constructor(
    private readonly ctx: WorldCtx,
    private readonly atmo: Atmosphere,
  ) {
    this.seed = hashString(`weather:${String(ctx.k.boot?.seed ?? 1)}`);
    ctx.addTicker((_dt, t) => this.update(t));
  }

  /** Switch weather now (instant during setup, otherwise a FADE-second blend). */
  set(kind: WeatherKind): void {
    const t0 = this.ctx.now();
    // A call at an earlier time than the last change (loop restart, seek back) rewrites
    // the future; repeating the same call at the same time is ignored.
    const last = this.changes[this.changes.length - 1];
    if (last && Math.abs(last.t0 - t0) < 1e-3 && last.kind === kind) return;
    this.changes = this.changes.filter((c) => c.t0 < t0 - 1e-6);
    const from = this.evaluate(t0, stateOf('clear'));
    this.changes.push({ t0, kind, instant: t0 <= 0.05, from, to: stateOf(kind) });
    if (kind !== 'clear') this.ensureSystems(kind);
    this.update(Math.max(t0, this.ctx.time.value));
  }

  private ensureSystems(kind: WeatherKind): void {
    const make = (key: 'rain' | 'heavy' | 'snow', preset: 'rain' | 'snow', extra: { count?: number; speed?: number }): void => {
      if (this.systems[key]) return;
      const sys = createParticles(this.ctx, preset, { ...extra, opacity: 0 });
      sys.name = `weather:${key}`;
      sys.visible = false;
      this.systems[key] = sys;
    };
    if (kind === 'rain' || kind === 'storm') make('rain', 'rain', {});
    if (kind === 'storm') make('heavy', 'rain', { count: this.ctx.mobile ? 2500 : 5000, speed: 1.3 });
    if (kind === 'snow') make('snow', 'snow', {});
  }

  /** Weather state at time t (pure over the change list). */
  private evaluate(t: number, out: WeatherState): WeatherState {
    let c: Change | null = null;
    for (const ch of this.changes) if (ch.t0 <= t) c = ch;
    if (!c) return mixState(this.clearState, this.clearState, 0, out);
    const p = c.instant ? 1 : smoothstep(0, 1, (t - c.t0) / FADE);
    return mixState(c.from, c.to, p, out);
  }

  private readonly clearState = stateOf('clear');

  /** ∫ wind dt from 0 to t (analytic over the fades), so particle drift never jumps. */
  private drift(t: number): number {
    let acc = 0;
    let prevT = 0;
    let prevWind = this.clearState.wind;
    for (let i = 0; i < this.changes.length; i++) {
      const c = this.changes[i];
      if (c.t0 > t) break;
      acc += prevWind * Math.max(0, c.t0 - prevT);
      const end = Math.min(t, i + 1 < this.changes.length ? this.changes[i + 1].t0 : t);
      const d = Math.max(0, end - c.t0);
      const w0 = c.from.wind;
      const w1 = c.to.wind;
      if (c.instant) acc += w1 * d;
      else {
        const u = Math.min(1, d / FADE);
        // ∫ smoothstep = u³ − u⁴/2 (in units of FADE).
        acc += FADE * (w0 * u + (w1 - w0) * (u * u * u - (u * u * u * u) / 2));
        if (d > FADE) acc += w1 * (d - FADE);
      }
      prevT = end;
      prevWind = c.instant || d >= FADE ? w1 : w0 + (w1 - w0) * smoothstep(0, 1, d / FADE);
    }
    if (t > prevT) acc += prevWind * (t - prevT);
    return acc;
  }

  /**
   * Lightning flash 0–1 at time t: hashed strikes (~1 every 6 s) with after-flickers, plus
   * one strike shortly after each storm rolls in so a short storm always shows lightning.
   */
  private flash(t: number): number {
    let f = 0;
    const n = Math.floor(t);
    for (let k = n - 1; k <= n; k++) {
      if (hash01(this.seed + k * 7919) > 0.17) continue;
      f += strike(t - (k + hash01(this.seed ^ (k * 104729 + 13)) * 0.9));
    }
    for (const c of this.changes) {
      if (c.kind === 'storm' && t >= c.t0) f += strike(t - (c.t0 + (c.instant ? 1.2 : FADE * 0.9)));
    }
    return Math.min(1.2, f);
  }

  private update(t: number): void {
    const s = this.evaluate(t, this.cur);
    const w = this.atmo.weather;
    w.gloom = s.gloom;
    w.clouds = s.clouds;
    w.fog = s.fog;
    w.fogTint.copy(s.tint);
    w.flash = s.lightning > 0.01 ? s.lightning * this.flash(t) : 0;
    this.ctx.wind.value = s.wind;
    this.ctx.windDrift.value = this.changes.length ? this.drift(t) : t;
    this.setOpacity(this.systems.rain, s.rain);
    this.setOpacity(this.systems.heavy, s.heavy);
    this.setOpacity(this.systems.snow, s.snow);
  }

  private setOpacity(sys: ParticleSystem | undefined, v: number): void {
    if (!sys) return;
    sys.material.uniforms.uOpacity.value = v;
    sys.visible = v > 0.002;
  }
}

/** Brightness of one strike `dt` seconds after it hits: main flash + two after-flickers. */
function strike(dt: number): number {
  if (dt < 0 || dt > 1.2) return 0;
  let f = Math.exp(-dt * 9);
  if (dt > 0.13) f += 0.7 * Math.exp(-(dt - 0.13) * 12);
  if (dt > 0.31) f += 0.35 * Math.exp(-(dt - 0.31) * 10);
  return f;
}
