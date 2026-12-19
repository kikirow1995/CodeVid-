/**
 * game module: CV.game, CV.input, CV.controllers, CV.tilemap, CV.ai, CV.hud, CV.sprites,
 * CV.save; provides k.services.simulateInput (headless autopilot, also drives games during video
 * export in record mode). See runtime/docs/game.md.
 */
import type { GameApi, GameOptions } from '../api';
import { ORDER, UPDATE_ORDER, type Kernel } from '../kernel';
import { createAiApi } from './ai';
import { ModuleCtx } from './context';
import { createControllersApi } from './controllers';
import { GameImpl } from './game';
import { HudImpl } from './hud';
import { InputSystem } from './input/input';
import { SaveStore } from './save';
import { Autopilot } from './simulate';
import { SheetRegistry } from './sprites/sheet';
import { SpriteFactory } from './sprites/sprites';
import { createTilemapApi } from './tilemap/tilemap';

export function installGame(k: Kernel): void {
  const mod = new ModuleCtx(k);
  const sheets = new SheetRegistry();
  const input = new InputSystem(mod);
  const hud = new HudImpl(mod);
  const save = new SaveStore(mod);
  const sprites = new SpriteFactory(mod, sheets);
  let current: GameImpl | null = null;

  const gameApi: GameApi = {
    create(opts?: GameOptions) {
      if (current && !current.isDisposed) {
        mod.warn('game-recreate', 'CV.game.create() called again — the previous game was replaced (create one game and restart() it instead)');
        current.dispose();
      }
      current = new GameImpl(mod, sheets, input, hud, save, opts);
      return current;
    },
  };

  k.define('game', gameApi);
  k.define('input', input.api);
  k.define('controllers', createControllersApi(mod, input));
  k.define('tilemap', createTilemapApi(mod, sheets));
  k.define('ai', createAiApi(mod));
  k.define('hud', hud.api);
  k.define('sprites', sprites.api);
  k.define('save', save.api);

  const pilot = new Autopilot(mod, input, () => current);
  k.services.simulateInput = (t, frame) => pilot.step(t, frame);

  // Headless start-at: the runner only simulates input from startAt on, so during the
  // fast-forward the autopilot is driven from here with the previous frame's time — the same
  // call sequence as a run from 0 (identical game state at startAt).
  // Record mode (video export): nobody can press anything in the export frame, so while a
  // CV.game exists the autopilot plays it ("attract mode", deterministic) instead of the video
  // showing the title screen for its whole length. Opt out with boot.record.simulateInput: false.
  const recordPilot = k.mode === 'record' && k.boot.record?.simulateInput !== false;
  let prevT = 0, prevFrame = 0;
  const ffPilot = (): void => {
    const headlessFF = k.mode === 'headless' && k.clock.fastForwarding && k.boot.headless?.simulateInput !== false;
    const exporting = recordPilot && !!current && !current.isDisposed;
    if (!headlessFF && !exporting) return;
    try {
      pilot.step(prevT, prevFrame);
    } catch (err) {
      k.reportError(err, 'error');
    }
  };

  // input edges are latched once per frame, right before the game's fixed steps
  k.on(
    'update',
    () => {
      ffPilot();
      prevT = k.clock.time;
      prevFrame = k.clock.frame;
      input.latch();
    },
    UPDATE_ORDER.game - 1,
  );
  k.on('draw', (ctx, t, dt) => hud.draw(ctx, t, dt), ORDER.ui + 10);
  input.attach();
}
