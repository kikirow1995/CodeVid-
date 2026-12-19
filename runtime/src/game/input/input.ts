/**
 * CV.input — keyboard, pointer (stage + world coords), tap/swipe, gamepad, touch controls and an
 * action map, unified as "codes" (KeyboardEvent.code, 'Mouse0', 'Pad:A', 'Touch:jump').
 *
 * Edge consistency: edges (pressed/released/tap/swipe) are latched once per frame before the
 * update phase. Frame-level code (CV.onUpdate, draw) sees them for the whole frame. Fixed-step
 * game code sees them in the FIRST fixed step that runs after they happened (later steps of the
 * same frame see none), so a press is neither lost on 0-step frames nor doubled on 2-step ones.
 */
import type { InputApi } from '../../api';
import type { ModuleCtx } from '../context';
import { num } from '../util/guard';
import { DEFAULT_BINDINGS, DIRECTIONS, NOT_ANY, PAD_BUTTONS, codeFromKey } from './bindings';
import { TouchControls } from './touch-controls';

type SwipeDir = 'left' | 'right' | 'up' | 'down';

interface EdgeSet {
  down: Set<string>;
  up: Set<string>;
}

const edgeSet = (): EdgeSet => ({ down: new Set(), up: new Set() });

const SWIPE_CODES: Record<SwipeDir, string> = { left: '@swipe:left', right: '@swipe:right', up: '@swipe:up', down: '@swipe:down' };

export class InputSystem {
  /** Codes currently held (keyboard, mouse, pad, touch buttons, simulated). */
  readonly held = new Set<string>();
  private raw = edgeSet();
  private frame = edgeSet();
  private pend = edgeSet();
  private step = edgeSet();
  private inStep = false;
  /** Set by the active game each frame it runs (or is about to run) fixed steps. */
  stepConsumer = false;
  private readonly bindings = new Map<string, string[]>();
  private readonly actionPrev = new Map<string, boolean>();
  /** Actions/axes queried by project code: auto touch controls offer buttons for them. */
  readonly queried = new Set<string>();
  axisQueried = false;
  /** Analog sources (touch joystick, gamepad stick, simulator). */
  readonly stick = { x: 0, y: 0 };
  readonly pad = { x: 0, y: 0 };
  readonly sim = { x: 0, y: 0 };
  private padSeen = false;
  private readonly padHeld = new Set<string>();
  /** Primary pointer in stage units. */
  private readonly ptr = { x: 0, y: 0, down: false, id: -1, startX: 0, startY: 0, startT: 0, swiped: false };
  private touchSeen = false;
  readonly controls: TouchControls;
  private attached = false;
  readonly api: InputApi;
  /** Called on the first user gesture (the game unlocks audio inside the gesture). */
  onGesture: (() => void) | null = null;
  /** Prevent page scrolling for bound keys while a game runs. */
  gameActive = false;

  constructor(private readonly ctx: ModuleCtx) {
    for (const [a, codes] of Object.entries(DEFAULT_BINDINGS)) this.bindings.set(a, [...codes]);
    this.controls = new TouchControls(this, ctx);
    this.api = this.makeApi();
  }

  // ───────────────────────── device events ─────────────────────────

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    const opts: AddEventListenerOptions = { passive: false };
    window.addEventListener('keydown', (e) => this.onKey(e, true), opts);
    window.addEventListener('keyup', (e) => this.onKey(e, false), opts);
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    window.addEventListener('pointerdown', (e) => this.onPointerDown(e), opts);
    window.addEventListener('pointermove', (e) => this.onPointerMove(e), { passive: true });
    window.addEventListener('pointerup', (e) => this.onPointerUp(e), { passive: true });
    window.addEventListener('pointercancel', (e) => this.onPointerUp(e), { passive: true });
    window.addEventListener('gamepadconnected', () => (this.padSeen = true));
    window.addEventListener('contextmenu', (e) => {
      if (this.gameActive) e.preventDefault();
    });
    if (this.ctx.k.boot.device?.touch) this.touchSeen = true;
  }

  private isEditable(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (this.isEditable(e.target)) return;
    const code = e.code || codeFromKey(e.key);
    if (!code) return;
    if (down) {
      if (this.gameActive && this.isBound(code)) e.preventDefault();
      if (e.repeat || this.held.has(code)) return;
      this.press(code);
      if (!NOT_ANY.has(code)) this.raw.down.add('@any');
      this.userGesture();
    } else {
      this.release(code);
    }
  }

  private isBound(code: string): boolean {
    for (const codes of this.bindings.values()) if (codes.includes(code)) return true;
    return false;
  }

  /** Press a code (keyboard, pad, touch button, simulator). */
  press(code: string): void {
    if (this.held.has(code)) return;
    this.held.add(code);
    this.raw.down.add(code);
  }

  release(code: string): void {
    if (!this.held.has(code)) return;
    this.held.delete(code);
    this.raw.up.add(code);
  }

  releaseAll(): void {
    for (const c of [...this.held]) this.release(c);
    if (this.ptr.down) {
      this.ptr.down = false;
      this.ptr.id = -1;
      this.raw.up.add('@ptr');
    }
    this.stick.x = this.stick.y = 0;
  }

  private toStage(cx: number, cy: number): { x: number; y: number } {
    const st = this.ctx.stage();
    if (st) {
      try {
        return st.toStage(cx, cy);
      } catch {
        /* fall through */
      }
    }
    return { x: cx, y: cy };
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'touch' && !this.touchSeen) {
      this.touchSeen = true;
      this.controls.refresh();
    }
    if (this.isEditable(e.target)) return;
    this.userGesture();
    try {
      // Keyboard focus for the iframe; only with transient activation (otherwise Chrome logs a
      // permissions-policy violation, e.g. for synthetic events).
      const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
      if (e.isTrusted && (!ua || ua.isActive)) window.focus();
    } catch {
      /* sandboxed */
    }
    const p = this.toStage(e.clientX, e.clientY);
    if (e.pointerType === 'mouse') this.press('Mouse' + Math.max(0, Math.min(2, e.button)));
    this.raw.down.add('@tap');
    this.raw.down.add('@any');
    if (this.ptr.down && e.pointerId !== this.ptr.id) return; // secondary finger: tap only
    this.ptr.x = p.x;
    this.ptr.y = p.y;
    this.ptr.down = true;
    this.ptr.id = e.pointerId;
    this.ptr.startX = e.clientX;
    this.ptr.startY = e.clientY;
    this.ptr.startT = this.ctx.k.real.now();
    this.ptr.swiped = false;
    this.raw.down.add('@ptr');
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.ptr.down && e.pointerId !== this.ptr.id) return;
    const p = this.toStage(e.clientX, e.clientY);
    this.ptr.x = p.x;
    this.ptr.y = p.y;
    if (!this.ptr.down || this.ptr.swiped) return;
    const dx = e.clientX - this.ptr.startX, dy = e.clientY - this.ptr.startY;
    const vmin = Math.min(window.innerWidth || 400, window.innerHeight || 400);
    const thresh = Math.max(24, vmin * 0.07);
    if (dx * dx + dy * dy < thresh * thresh) return;
    if (this.ctx.k.real.now() - this.ptr.startT > 600) return;
    this.ptr.swiped = true;
    const dir: SwipeDir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    this.raw.down.add(SWIPE_CODES[dir]);
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerType === 'mouse') this.release('Mouse' + Math.max(0, Math.min(2, e.button)));
    if (e.pointerId !== this.ptr.id) return;
    const p = this.toStage(e.clientX, e.clientY);
    this.ptr.x = p.x;
    this.ptr.y = p.y;
    this.ptr.down = false;
    this.ptr.id = -1;
    this.raw.up.add('@ptr');
  }

  /** A real user gesture (key, pointer, pad button, touch control): unlocks audio and haptics. */
  userGesture(): void {
    this.activated = true;
    if (this.onGesture) this.ctx.call('input gesture', this.onGesture);
  }

  /** A real user gesture happened (simulated input never counts). */
  private activated = false;

  /**
   * Haptics, only after a real gesture (Chrome logs an intervention error for vibrate() in a
   * never-activated cross-origin frame) and never in headless runs or while fast-forwarding.
   */
  vibrate(ms: number | number[]): void {
    if (!this.activated || this.ctx.k.mode === 'headless' || this.ctx.k.clock.fastForwarding) return;
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (ua && !ua.hasBeenActive) return;
      navigator.vibrate(ms);
    } catch {
      /* unsupported or blocked in the sandbox */
    }
  }

  /** Pad buttons down this frame (reused set). */
  private readonly padNow = new Set<string>();

  private pollPad(): void {
    if (!this.padSeen || this.ctx.k.mode === 'headless') return;
    let gp: Gamepad | null = null;
    try {
      const list = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const g of list) if (g && g.connected) { gp = g; break; }
    } catch {
      return;
    }
    const now = this.padNow;
    now.clear();
    if (gp) {
      const buttons = gp.buttons;
      for (let i = 0; i < buttons.length && i < PAD_BUTTONS.length; i++) {
        const b = buttons[i];
        if (b && (b.pressed || b.value > 0.5)) now.add(PAD_BUTTONS[i]!);
      }
      const ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
      const mag = Math.hypot(ax, ay);
      const dead = 0.2;
      const k = mag < dead ? 0 : Math.min(1, (mag - dead) / (1 - dead)) / (mag || 1);
      this.pad.x = ax * k;
      this.pad.y = ay * k;
    } else {
      this.pad.x = this.pad.y = 0;
    }
    for (const c of this.padHeld) if (!now.has(c)) this.release(c);
    for (const c of now) {
      if (!this.padHeld.has(c)) {
        this.press(c);
        this.raw.down.add('@any');
        this.userGesture();
      }
    }
    this.padHeld.clear();
    for (const c of now) this.padHeld.add(c);
  }

  // ───────────────────────── latching ─────────────────────────

  /** Once per frame, before the update phase. */
  latch(): void {
    this.pollPad();
    for (const name of this.bindings.keys()) this.latchAction(name);
    for (const name of this.queried) if (!this.bindings.has(name)) this.latchAction(name);
    let t = this.frame;
    this.frame = this.raw;
    this.raw = t;
    this.raw.down.clear();
    this.raw.up.clear();
    if (!this.stepConsumer) {
      this.pend.down.clear();
      this.pend.up.clear();
    }
    this.stepConsumer = false;
    for (const c of this.frame.down) this.pend.down.add(c);
    for (const c of this.frame.up) this.pend.up.add(c);
    t = this.step;
    if (!this.inStep) {
      t.down.clear();
      t.up.clear();
    }
  }

  private latchAction(name: string): void {
    const now = this.actionHeld(name);
    const prev = this.actionPrev.get(name) ?? false;
    let pressed = now && !prev, released = !now && prev;
    if (!pressed || !released) {
      for (const c of this.codesFor(name)) {
        if (this.raw.down.has(c)) {
          pressed = true;
          // Pressed and released between two frames: still a (very short) press.
          if (!now && this.raw.up.has(c)) released = true;
        }
      }
    }
    if (pressed) this.raw.down.add('@a:' + name);
    if (released) this.raw.up.add('@a:' + name);
    this.actionPrev.set(name, now);
  }

  /** Drop edges not yet consumed by a fixed step (e.g. presses made on the title screen). */
  discardPending(): void {
    this.pend.down.clear();
    this.pend.up.clear();
  }

  beginStep(): void {
    this.inStep = true;
    const t = this.step;
    this.step = this.pend;
    this.pend = t;
    this.pend.down.clear();
    this.pend.up.clear();
  }

  endStep(): void {
    this.inStep = false;
  }

  private get edges(): EdgeSet {
    return this.inStep ? this.step : this.frame;
  }

  // ───────────────────────── queries (internal: no usage tracking) ─────────────────────────

  codesFor(action: string): string[] {
    return this.bindings.get(action) ?? [];
  }

  private anyHeld(codes: readonly string[]): boolean {
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  /** Strongest analog source on an axis (touch stick, gamepad, simulator). */
  analog(axis: 'x' | 'y'): number {
    const a = this.stick[axis], b = this.pad[axis], c = this.sim[axis];
    let v = a;
    if (Math.abs(b) > Math.abs(v)) v = b;
    if (Math.abs(c) > Math.abs(v)) v = c;
    return v;
  }

  axisRaw(axis: 'x' | 'y'): number {
    const neg = axis === 'x' ? 'left' : 'up', pos = axis === 'x' ? 'right' : 'down';
    const digital = (this.digitalHeld(pos) ? 1 : 0) - (this.digitalHeld(neg) ? 1 : 0);
    const an = this.analog(axis);
    const v = Math.abs(an) > Math.abs(digital) ? an : digital;
    return Math.max(-1, Math.min(1, v));
  }

  private digitalHeld(name: string): boolean {
    return this.anyHeld(this.codesFor(name)) || this.held.has('Touch:' + name);
  }

  actionHeld(name: string): boolean {
    if (this.digitalHeld(name)) return true;
    switch (name) {
      case 'left': return this.analog('x') < -0.5;
      case 'right': return this.analog('x') > 0.5;
      case 'up': return this.analog('y') < -0.5;
      case 'down': return this.analog('y') > 0.5;
      default: return false;
    }
  }

  actionPressedRaw(name: string): boolean {
    return this.edges.down.has('@a:' + name);
  }

  actionReleasedRaw(name: string): boolean {
    return this.edges.up.has('@a:' + name);
  }

  get tapRaw(): boolean {
    return this.edges.down.has('@tap');
  }

  get anyPressed(): boolean {
    return this.edges.down.has('@any');
  }

  swipeRaw(): SwipeDir | null {
    const d = this.edges.down;
    for (const dir of DIRECTIONS) if (d.has(SWIPE_CODES[dir])) return dir;
    return null;
  }

  get pointerDown(): boolean {
    return this.ptr.down;
  }

  get touch(): boolean {
    return this.touchSeen;
  }

  // ───────────────────────── simulation hooks ─────────────────────────

  simKey(code: string, down: boolean): void {
    if (down) {
      if (!this.held.has(code)) {
        this.press(code);
        if (!NOT_ANY.has(code)) this.raw.down.add('@any');
      }
    } else this.release(code);
  }

  simPointer(x: number, y: number, down: boolean): void {
    this.ptr.x = x;
    this.ptr.y = y;
    if (down && !this.ptr.down) {
      this.ptr.down = true;
      this.ptr.id = -2;
      this.raw.down.add('@ptr');
      this.raw.down.add('@tap');
      this.raw.down.add('@any');
    } else if (!down && this.ptr.down && this.ptr.id === -2) {
      this.ptr.down = false;
      this.ptr.id = -1;
      this.raw.up.add('@ptr');
    }
  }

  simSwipe(dir: SwipeDir): void {
    this.raw.down.add(SWIPE_CODES[dir]);
  }

  // ───────────────────────── public API ─────────────────────────

  private makeApi(): InputApi {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    const pointer = {
      get x() { return self.ptr.x; },
      get y() { return self.ptr.y; },
      get down() { return self.ptr.down; },
      get pressed() { return self.edges.down.has('@ptr'); },
      get released() { return self.edges.up.has('@ptr'); },
      get worldX() { return self.ctx.camera().toWorld({ x: self.ptr.x, y: self.ptr.y }).x; },
      get worldY() { return self.ctx.camera().toWorld({ x: self.ptr.x, y: self.ptr.y }).y; },
    };
    const checkCode = (code: unknown, fn: string): string => {
      if (typeof code === 'string' && code) {
        if (code.length === 1 || /^[a-z]+$/.test(code)) {
          // 'a', 'space', 'arrowleft' → KeyboardEvent.code; frequent AI mistake.
          const fixed = code === ' ' || code.toLowerCase() === 'space' ? 'Space' : code.length === 1 ? codeFromKey(code) : code.toLowerCase().startsWith('arrow') ? 'Arrow' + code.slice(5, 6).toUpperCase() + code.slice(6) : code;
          if (fixed !== code) this.ctx.warn('code:' + code, `CV.input.${fn}('${code}'): use KeyboardEvent.code names like '${fixed}' — treating it as '${fixed}'`);
          return fixed;
        }
        return code;
      }
      this.ctx.warn('code-invalid:' + fn, `CV.input.${fn}() needs a key code string such as 'ArrowLeft' or 'Space'`);
      return '';
    };
    const checkAction = (name: unknown, fn: string): string => {
      if (typeof name !== 'string' || !name) {
        this.ctx.warn('action-invalid:' + fn, `CV.input.${fn}() needs an action name ('jump', 'fire', 'left', …)`);
        return '';
      }
      if (!this.bindings.has(name) && !this.queried.has(name)) {
        this.ctx.warn('action-unbound:' + name, `CV.input.${fn}('${name}'): no keys are bound to '${name}' — bind them with CV.input.bind('${name}', ['KeyQ']) (a touch button '${name}' works automatically)`);
      }
      if (!this.queried.has(name)) {
        this.queried.add(name);
        this.controls.refresh();
      }
      return name;
    };
    return {
      key: (code: string) => this.held.has(checkCode(code, 'key')),
      pressed: (code: string) => this.edges.down.has(checkCode(code, 'pressed')),
      released: (code: string) => this.edges.up.has(checkCode(code, 'released')),
      axis: (name: 'x' | 'y') => {
        if (name !== 'x' && name !== 'y') {
          this.ctx.warn('axis-name', `CV.input.axis('${String(name)}'): use 'x' or 'y'`);
          return 0;
        }
        if (!this.axisQueried) {
          this.axisQueried = true;
          this.controls.refresh();
        }
        return this.axisRaw(name);
      },
      action: (name: string) => {
        const n = checkAction(name, 'action');
        return n ? this.actionHeld(n) : false;
      },
      actionPressed: (name: string) => {
        const n = checkAction(name, 'actionPressed');
        return n ? this.actionPressedRaw(n) : false;
      },
      get pointer() {
        return pointer;
      },
      get swipe() {
        return self.swipeRaw();
      },
      get tap() {
        return self.tapRaw;
      },
      joystick: (opts?: { side?: 'left' | 'right'; size?: number }) => {
        const side = opts?.side === 'right' ? 'right' : 'left';
        this.controls.explicitStick = { kind: 'joystick', side, size: num(opts?.size, 0, 0, 400) };
        this.axisQueried = true;
        this.controls.refresh();
      },
      buttons: (names: string[], opts?: { side?: 'left' | 'right' }) => {
        if (!Array.isArray(names)) {
          this.ctx.warn('buttons-arg', 'CV.input.buttons(names): pass an array such as ["jump", "fire"]');
          return;
        }
        const list = names.filter((n) => typeof n === 'string' && n).slice(0, 4);
        this.controls.explicitButtons = { names: list, side: opts?.side === 'left' ? 'left' : 'right' };
        for (const n of list) this.queried.add(n);
        this.controls.refresh();
      },
      bind: (action: string, codes: string[]) => {
        if (typeof action !== 'string' || !action) {
          this.ctx.warn('bind-action', 'CV.input.bind(action, codes): action must be a non-empty string');
          return;
        }
        const list = (Array.isArray(codes) ? codes : [codes]).map((c) => checkCode(c, 'bind')).filter(Boolean);
        this.bindings.set(action, list);
      },
      vibrate: (ms: number | number[]) => this.vibrate(ms),
      get touch() {
        return self.touchSeen;
      },
    };
  }
}
