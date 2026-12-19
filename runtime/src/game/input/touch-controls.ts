/**
 * On-screen touch controls: a DOM overlay inside the stage root (never recorded). Dynamic virtual
 * joystick, optional d-pad / left-right arrows, labelled action buttons, multi-touch, translucent
 * glass look, safe-area aware. Every control writes into the input system as held codes
 * ('Touch:jump', 'Touch:left', …) or the analog stick, so the action map just works.
 */
import type { ModuleCtx } from '../context';
import type { InputSystem } from './input';

export type StickKind = 'joystick' | 'dpad' | 'arrows' | 'none';
export type TouchMode = 'auto' | 'joystick' | 'dpad' | 'buttons' | 'none';

export interface TouchHint {
  mode: TouchMode;
  /** Controller kinds attached to entities of the active game. */
  kinds: ReadonlySet<string>;
  buttons?: string[];
  /** Controls are shown only while gameplay runs (title/over screens take taps). */
  playing: boolean;
}

interface Plan {
  stick: StickKind;
  stickSide: 'left' | 'right';
  buttons: string[];
  visible: boolean;
  key: string;
}

const DIRS = new Set(['left', 'right', 'up', 'down', 'pause']);
const CSS_ID = 'cvg-touch-style';

const ICONS: Record<string, string> = {
  jump: '<path d="M6 15l6-6 6 6" />',
  up: '<path d="M6 15l6-6 6 6" />',
  fire: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  action: '<path d="M8 12.5l3 3 5.5-6.5"/><circle cx="12" cy="12" r="8.5"/>',
  shoot: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
  dash: '<path d="M4 12h11M11 6l6 6-6 6"/>',
  boost: '<path d="M13 3L6 13h5l-1 8 7-10h-5z"/>',
  slide: '<path d="M6 9l6 6 6-6" />',
  down: '<path d="M6 9l6 6 6-6" />',
  left: '<path d="M15 6l-6 6 6 6" />',
  right: '<path d="M9 6l6 6-6 6" />',
};

const STYLE = `
.cvg-touch{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:40;opacity:0;transition:opacity .25s ease;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --s:clamp(54px,14vmin,96px);
  --pl:calc(env(safe-area-inset-left,0px) + 3.5vmin + 6px);--pr:calc(env(safe-area-inset-right,0px) + 3.5vmin + 6px);
  --pb:calc(env(safe-area-inset-bottom,0px) + 4vmin + 6px)}
.cvg-touch.cvg-on{opacity:1}
.cvg-touch *{box-sizing:border-box;touch-action:none}
.cvg-glass{background:radial-gradient(circle at 34% 28%,rgba(255,255,255,.30),rgba(255,255,255,.10) 55%,rgba(10,14,30,.16));
  border:1.5px solid rgba(255,255,255,.45);box-shadow:0 6px 18px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.4);
  -webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px)}
.cvg-btn{position:absolute;pointer-events:auto;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;
  color:rgba(255,255,255,.95);transition:transform .07s ease,background-color .07s ease,box-shadow .07s ease;text-shadow:0 1px 2px rgba(0,0,0,.35)}
.cvg-btn svg{width:42%;height:42%;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 1px 1px rgba(0,0,0,.3))}
.cvg-btn span{font-size:calc(var(--s) * .15);font-weight:800;letter-spacing:.08em;margin-top:1px;opacity:.9;text-transform:uppercase}
.cvg-btn .cvg-letter{font-size:calc(var(--s) * .36);font-weight:800;letter-spacing:0;margin:0;opacity:1}
.cvg-btn.cvg-down{transform:scale(.88);background-color:rgba(255,255,255,.28);box-shadow:0 2px 8px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.5)}
.cvg-zone{position:absolute;top:22%;bottom:0;width:50%;pointer-events:auto}
.cvg-stick{position:absolute;width:calc(var(--s) * 1.9);height:calc(var(--s) * 1.9);margin:calc(var(--s) * -.95) 0 0 calc(var(--s) * -.95);border-radius:50%;
  pointer-events:none;opacity:.38;transition:opacity .18s ease}
.cvg-stick.cvg-live{opacity:1;transition:none}
.cvg-stick:after{content:"";position:absolute;left:50%;top:50%;width:34%;height:34%;margin:-17% 0 0 -17%;border-radius:50%;border:1px dashed rgba(255,255,255,.28)}
.cvg-knob{position:absolute;left:50%;top:50%;width:46%;height:46%;margin:-23% 0 0 -23%;border-radius:50%;
  background:radial-gradient(circle at 36% 30%,rgba(255,255,255,.95),rgba(225,232,255,.72) 60%,rgba(170,185,230,.6));
  box-shadow:0 4px 14px rgba(0,0,0,.35),inset 0 -2px 4px rgba(0,0,0,.15)}
.cvg-dpad{position:absolute;width:calc(var(--s) * 2.5);height:calc(var(--s) * 2.5);pointer-events:auto;left:var(--pl);bottom:var(--pb)}
.cvg-dpad i{position:absolute;width:34%;height:34%;border-radius:22%;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.9);transition:background-color .07s}
.cvg-dpad i svg{width:60%;height:60%;fill:none;stroke:currentColor;stroke-width:2.8;stroke-linecap:round;stroke-linejoin:round}
.cvg-dpad i.cvg-down{background-color:rgba(255,255,255,.35)}
.cvg-hint{position:absolute;left:50%;bottom:calc(var(--pb) + var(--s) * .2);transform:translateX(-50%);color:rgba(255,255,255,.7);font-size:13px;font-weight:700;letter-spacing:.06em}
`;

export class TouchControls {
  explicitStick: { kind: 'joystick' | 'dpad'; side: 'left' | 'right'; size: number } | null = null;
  explicitButtons: { names: string[]; side: 'left' | 'right' } | null = null;
  /** Supplied by the active game. */
  hint: (() => TouchHint) | null = null;
  private root: HTMLDivElement | null = null;
  private plan: Plan | null = null;
  private readonly cleanup: (() => void)[] = [];
  private readonly heldCodes = new Set<string>();

  constructor(private readonly input: InputSystem, private readonly ctx: ModuleCtx) {}

  /** Recompute which controls to show; rebuilds the DOM only when the plan changes. */
  refresh(): void {
    if (typeof document === 'undefined' || this.ctx.k.mode === 'headless') return;
    try {
      const plan = this.computePlan();
      if (!this.plan || plan.key !== this.plan.key) this.build(plan);
      this.plan = plan;
      if (this.root) this.root.classList.toggle('cvg-on', plan.visible);
      if (!plan.visible) this.releaseAll();
    } catch (err) {
      this.ctx.report(err, 'touch controls');
    }
  }

  private computePlan(): Plan {
    const hint = this.hint?.();
    const queried = [...this.input.queried].filter((n) => !DIRS.has(n));
    let stick: StickKind = 'none';
    let stickSide: 'left' | 'right' = 'left';
    let buttons: string[] = [];
    let wanted = false;
    if (this.explicitStick || this.explicitButtons) {
      wanted = true;
      if (this.explicitStick) {
        stick = this.explicitStick.kind;
        stickSide = this.explicitStick.side;
      }
      buttons = this.explicitButtons ? [...this.explicitButtons.names] : [];
    } else if (hint && hint.mode !== 'none') {
      wanted = this.input.touch || hint.mode !== 'auto';
      const kinds = hint.kinds;
      const extra = queried.filter((n) => n !== 'jump');
      if (hint.mode === 'joystick') {
        stick = 'joystick';
        buttons = queried;
      } else if (hint.mode === 'dpad') {
        stick = 'dpad';
        buttons = queried;
      } else if (hint.mode === 'buttons') {
        buttons = queried.length ? queried : ['jump'];
      } else if (kinds.has('platformer')) {
        stick = 'arrows';
        buttons = ['jump', ...extra];
      } else if (kinds.has('topdown') || kinds.has('car') || kinds.has('ship')) {
        stick = 'joystick';
        buttons = kinds.has('ship') && !queried.includes('fire') ? ['fire', ...queried] : queried;
        if (kinds.has('ship') && !this.input.codesFor('fire').length) buttons = queried;
      } else if (kinds.has('runner') || kinds.has('flappy')) {
        stick = 'none';
        buttons = extra; // tap anywhere does the jump/flap
      } else {
        stick = this.input.axisQueried || this.input.queried.has('left') || this.input.queried.has('right') || this.input.queried.has('up') || this.input.queried.has('down') ? 'joystick' : 'none';
        buttons = queried;
      }
      if (hint.buttons && hint.buttons.length) buttons = hint.buttons.filter((b) => typeof b === 'string' && !DIRS.has(b));
    }
    buttons = [...new Set(buttons)].slice(0, 4);
    const visible = wanted && (stick !== 'none' || buttons.length > 0) && (hint ? hint.playing : true);
    return { stick, stickSide, buttons, visible, key: `${stick}|${stickSide}|${buttons.join(',')}|${wanted}` };
  }

  private host(): HTMLElement | null {
    const st = this.ctx.stage();
    return st?.root ?? (typeof document !== 'undefined' ? document.body : null);
  }

  private build(plan: Plan): void {
    this.teardown();
    if (plan.stick === 'none' && !plan.buttons.length) return;
    const host = this.host();
    if (!host) return;
    if (!document.getElementById(CSS_ID)) {
      const st = document.createElement('style');
      st.id = CSS_ID;
      st.textContent = STYLE;
      (document.head || document.documentElement).appendChild(st);
    }
    const root = document.createElement('div');
    root.className = 'cvg-touch';
    root.setAttribute('aria-hidden', 'true');
    this.root = root;
    const btnSide = plan.stickSide === 'left' ? 'right' : 'left';
    if (plan.stick === 'joystick') this.buildJoystick(root, plan.stickSide);
    else if (plan.stick === 'dpad') this.buildDpad(root);
    else if (plan.stick === 'arrows') this.buildArrows(root);
    plan.buttons.forEach((name, i) => this.buildButton(root, name, i, this.explicitButtons?.side ?? btnSide));
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(root);
  }

  private teardown(): void {
    this.releaseAll();
    for (const fn of this.cleanup.splice(0)) fn();
    this.root?.remove();
    this.root = null;
  }

  private listen(el: HTMLElement, type: string, fn: (e: PointerEvent) => void): void {
    const h = (e: Event) => {
      const pe = e as PointerEvent;
      pe.preventDefault();
      pe.stopPropagation();
      if (type === 'pointerdown') this.input.userGesture();
      fn(pe);
    };
    el.addEventListener(type, h, { passive: false });
    this.cleanup.push(() => el.removeEventListener(type, h));
  }

  private capture(el: HTMLElement, id: number): void {
    try {
      el.setPointerCapture(id);
    } catch {
      /* synthetic events */
    }
  }

  private hold(code: string, on: boolean): void {
    if (on) {
      if (this.heldCodes.has(code)) return;
      this.heldCodes.add(code);
      this.input.press(code);
    } else if (this.heldCodes.delete(code)) {
      this.input.release(code);
    }
  }

  private releaseAll(): void {
    for (const c of [...this.heldCodes]) this.hold(c, false);
    this.input.stick.x = this.input.stick.y = 0;
    this.root?.querySelectorAll('.cvg-down').forEach((el) => el.classList.remove('cvg-down'));
  }

  private buildButton(root: HTMLElement, name: string, i: number, side: 'left' | 'right'): void {
    const el = document.createElement('div');
    el.className = 'cvg-btn cvg-glass';
    const big = i === 0 ? 1.18 : 0.94;
    const spots = [
      [0, 0],
      [1.32, 0.12],
      [0.16, 1.36],
      [1.44, 1.42],
    ];
    const [dx, dy] = spots[i] ?? [0, 0];
    el.style.width = el.style.height = `calc(var(--s) * ${big})`;
    el.style.bottom = `calc(var(--pb) + var(--s) * ${dy! + (i === 0 ? 0 : 0.12)})`;
    el.style[side] = `calc(var(--p${side === 'right' ? 'r' : 'l'}) + var(--s) * ${dx! + (i === 0 ? 0 : 0.12)})`;
    const icon = ICONS[name];
    el.innerHTML = icon
      ? `<svg viewBox="0 0 24 24">${icon}</svg><span>${escapeHtml(name.slice(0, 6))}</span>`
      : `<span class="cvg-letter">${escapeHtml(name.length <= 2 ? name.toUpperCase() : name.slice(0, 1).toUpperCase())}</span>${name.length > 2 ? `<span>${escapeHtml(name.slice(0, 6))}</span>` : ''}`;
    const code = 'Touch:' + name;
    const pointers = new Set<number>();
    const down = (e: PointerEvent) => {
      this.capture(el, e.pointerId);
      pointers.add(e.pointerId);
      el.classList.add('cvg-down');
      this.hold(code, true);
      this.buzz();
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size) return;
      el.classList.remove('cvg-down');
      this.hold(code, false);
    };
    this.listen(el, 'pointerdown', down);
    this.listen(el, 'pointerup', up);
    this.listen(el, 'pointercancel', up);
    root.appendChild(el);
  }

  private buildArrows(root: HTMLElement): void {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;pointer-events:auto;left:var(--pl);bottom:var(--pb);width:calc(var(--s) * 2.45);height:calc(var(--s) * 1.12)';
    const mk = (dir: 'left' | 'right') => {
      const b = document.createElement('div');
      b.className = 'cvg-btn cvg-glass';
      b.style.cssText = `pointer-events:none;width:calc(var(--s) * 1.12);height:calc(var(--s) * 1.12);bottom:0;${dir}:0`;
      b.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[dir]}</svg>`;
      wrap.appendChild(b);
      return b;
    };
    const L = mk('left'), R = mk('right');
    const active = new Map<number, 'left' | 'right'>();
    const sync = () => {
      const vals = new Set(active.values());
      this.hold('Touch:left', vals.has('left'));
      this.hold('Touch:right', vals.has('right'));
      L.classList.toggle('cvg-down', vals.has('left'));
      R.classList.toggle('cvg-down', vals.has('right'));
    };
    const pick = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      active.set(e.pointerId, e.clientX < r.left + r.width / 2 ? 'left' : 'right');
      sync();
    };
    this.listen(wrap, 'pointerdown', (e) => {
      this.capture(wrap, e.pointerId);
      pick(e);
      this.buzz();
    });
    this.listen(wrap, 'pointermove', (e) => {
      if (active.has(e.pointerId)) pick(e);
    });
    const end = (e: PointerEvent) => {
      active.delete(e.pointerId);
      sync();
    };
    this.listen(wrap, 'pointerup', end);
    this.listen(wrap, 'pointercancel', end);
    root.appendChild(wrap);
  }

  private buildDpad(root: HTMLElement): void {
    const pad = document.createElement('div');
    pad.className = 'cvg-dpad';
    const arms: Record<string, HTMLElement> = {};
    const pos: Record<string, string> = { up: 'left:33%;top:0', down: 'left:33%;bottom:0', left: 'left:0;top:33%', right: 'right:0;top:33%' };
    for (const d of ['up', 'down', 'left', 'right']) {
      const i = document.createElement('i');
      i.className = 'cvg-glass';
      i.style.cssText = pos[d]!;
      i.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[d] ?? ''}</svg>`;
      pad.appendChild(i);
      arms[d] = i;
    }
    let id = -1;
    const apply = (dirs: Set<string>) => {
      for (const d of ['up', 'down', 'left', 'right']) {
        this.hold('Touch:' + d, dirs.has(d));
        arms[d]!.classList.toggle('cvg-down', dirs.has(d));
      }
    };
    const pick = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const dirs = new Set<string>();
      if (Math.hypot(dx, dy) > r.width * 0.12) {
        const a = Math.atan2(dy, dx);
        const sector = Math.round(a / (Math.PI / 4)); // 8-way
        const map: Record<string, string[]> = {
          '0': ['right'], '1': ['right', 'down'], '2': ['down'], '3': ['down', 'left'], '4': ['left'], '-4': ['left'],
          '-3': ['left', 'up'], '-2': ['up'], '-1': ['up', 'right'],
        };
        for (const d of map[String(sector)] ?? []) dirs.add(d);
      }
      apply(dirs);
    };
    this.listen(pad, 'pointerdown', (e) => {
      if (id !== -1) return;
      id = e.pointerId;
      this.capture(pad, id);
      pick(e);
      this.buzz();
    });
    this.listen(pad, 'pointermove', (e) => {
      if (e.pointerId === id) pick(e);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      apply(new Set());
    };
    this.listen(pad, 'pointerup', end);
    this.listen(pad, 'pointercancel', end);
    root.appendChild(pad);
  }

  private buildJoystick(root: HTMLElement, side: 'left' | 'right'): void {
    const zone = document.createElement('div');
    zone.className = 'cvg-zone';
    zone.style[side] = '0';
    const base = document.createElement('div');
    base.className = 'cvg-stick cvg-glass';
    const knob = document.createElement('div');
    knob.className = 'cvg-knob';
    base.appendChild(knob);
    const restX = `calc(var(--p${side === 'left' ? 'l' : 'r'}) + var(--s) * 1.15)`;
    const rest = () => {
      base.classList.remove('cvg-live');
      base.style.left = side === 'left' ? restX : '';
      base.style.right = side === 'right' ? `calc(${restX} - var(--s) * 1.9)` : '';
      base.style.top = '';
      base.style.bottom = `calc(var(--pb) + var(--s) * .2)`;
      base.style.transform = '';
      knob.style.transform = '';
    };
    rest();
    let id = -1, cx = 0, cy = 0;
    const radius = () => base.getBoundingClientRect().width * 0.5 || 60;
    const place = (x: number, y: number) => {
      const r = root.getBoundingClientRect();
      base.style.left = `${x - r.left}px`;
      base.style.top = `${y - r.top}px`;
      base.style.right = base.style.bottom = '';
      base.style.marginTop = '';
    };
    const move = (e: PointerEvent) => {
      const R = radius() * 0.8;
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const d = Math.hypot(dx, dy);
      // Dragging past the rim pulls the base along: the stick never "runs out".
      if (d > R * 1.35) {
        const k = (d - R * 1.35) / d;
        cx += dx * k;
        cy += dy * k;
        place(cx, cy);
        dx = e.clientX - cx;
        dy = e.clientY - cy;
      }
      const dd = Math.hypot(dx, dy);
      const lim = dd > R ? R / dd : 1;
      knob.style.transform = `translate(${dx * lim}px, ${dy * lim}px)`;
      const mag = Math.min(1, dd / R);
      const dead = 0.14;
      const out = mag < dead ? 0 : (mag - dead) / (1 - dead);
      this.input.stick.x = dd ? (dx / dd) * out : 0;
      this.input.stick.y = dd ? (dy / dd) * out : 0;
    };
    this.listen(zone, 'pointerdown', (e) => {
      if (id !== -1) return;
      id = e.pointerId;
      this.capture(zone, id);
      cx = e.clientX;
      cy = e.clientY;
      base.style.marginTop = '';
      base.classList.add('cvg-live');
      place(cx, cy);
      knob.style.transform = '';
      this.input.stick.x = this.input.stick.y = 0;
    });
    this.listen(zone, 'pointermove', (e) => {
      if (e.pointerId === id) move(e);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      this.input.stick.x = this.input.stick.y = 0;
      rest();
    };
    this.listen(zone, 'pointerup', end);
    this.listen(zone, 'pointercancel', end);
    root.appendChild(zone);
    root.appendChild(base);
  }

  private buzz(): void {
    this.input.vibrate(8);
  }

  destroy(): void {
    this.teardown();
    this.plan = null;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
