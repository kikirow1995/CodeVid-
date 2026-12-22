// The game kit on a real kernel in happy-dom (no canvas: nothing is drawn, everything runs).
import { beforeAll, describe, expect, it } from 'vitest';
import { BRIDGE_VERSION } from '../bridge-protocol';
import type { CVApi, Entity } from '../api';
import { createKernel } from '../core/kernel-impl';
import { installGfx } from '../gfx';
import type { Kernel } from '../kernel';
import { installGame } from './index';

let k: Kernel;
let CV: CVApi;
const run = async (seconds: number): Promise<void> => {
  for (let i = 0; i < Math.round(seconds * 30); i++) await k.driver.step(1 / 30);
};

beforeAll(async () => {
  k = createKernel({ v: BRIDGE_VERSION, channel: 'test', mode: 'headless', aspect: '16:9', seed: 7, muted: true, volume: 1, autoplay: true, assets: [], epoch: 0, headless: { duration: 1, captureTimes: [] } });
  k.driver.setManual(true);
  installGfx(k);
  installGame(k);
  CV = k.cv;
  k.finalize();
  await k.started;
});

const player = (game: { add(o: object): Entity }): Entity => game.add({ tag: 'player', x: 400, y: 400, w: 60, h: 60 });

describe('lives', () => {
  it('depend on the controller, also in a game without screens', () => {
    const plain = CV.game.create({ screens: false });
    player(plain);
    expect(plain.lives).toBe(3);
    const flying = CV.game.create({ screens: false });
    CV.controllers.flap(player(flying));
    expect(flying.lives).toBe(1);
  });

  it('keep the number a piece sets while it is being built', async () => {
    const game = CV.game.create({ screens: { title: 'Test' } });
    CV.controllers.topdown(player(game));
    game.lives = 5;
    game.start();
    await run(0.1);
    expect(game.lives).toBe(5);
  });

  it('are lost one by one, then the game is over', async () => {
    const game = CV.game.create({ screens: false, gravity: 0 });
    const restarts: unknown[] = [];
    let over = 0;
    const setup = (): void => {
      CV.controllers.topdown(player(game));
    };
    setup();
    game.on('restart', (info?: unknown) => {
      restarts.push(info);
      setup();
    });
    game.on('over', () => over++);
    game.lives = 2;
    await run(0.1);
    game.player!.destroy();
    await run(1.5);
    expect(restarts).toEqual([{ retry: true, lives: 1 }]);
    expect(game.lives).toBe(1);
    game.player!.destroy();
    await run(1.5);
    expect(over).toBe(1);
    expect(game.lives).toBe(0);
    game.restart();
    expect(restarts[1]).toEqual({ retry: false, lives: 3 });
    expect(game.lives).toBe(3);
  });
});

describe('controllers', () => {
  it('still know the flight controller by its earlier name', () => {
    const api = CV.controllers as unknown as Record<string, unknown>;
    expect(api.flappy).toBe(api.flap);
  });
});
