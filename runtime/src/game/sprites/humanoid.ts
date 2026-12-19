/**
 * Humanoid pixel characters (hero, knight, wizard, robot, skeleton, zombie) on a 16×20 grid,
 * facing right. Frames: 0–1 idle, 2–5 run, 6 jump, 7 fall, 8 hurt.
 */
import type { BuildCtx } from './kinds';
import { T_BASE, T_DARK, T_LIGHT, T_SHINE } from './pixel';

export type HumanoidKind = 'hero' | 'knight' | 'wizard' | 'robot' | 'skeleton' | 'zombie';

interface Pose {
  bob: number;
  /** Leg x positions (left edge, 2 px wide) and lift (rows shortened). */
  ax: number;
  bx: number;
  aLift: number;
  bLift: number;
  /** Arm offsets. */
  backDx: number;
  backDy: number;
  frontDx: number;
  frontDy: number;
  armsUp: boolean;
  hurt: boolean;
  lean: number;
}

function pose(f: number): Pose {
  const p: Pose = { bob: 0, ax: 5, bx: 9, aLift: 0, bLift: 0, backDx: 0, backDy: 0, frontDx: 0, frontDy: 0, armsUp: false, hurt: false, lean: 0 };
  switch (f) {
    case 1:
      p.bob = 1;
      break;
    case 2:
      Object.assign(p, { ax: 4, bx: 10, backDx: 1, frontDx: -1, frontDy: 0, lean: 0 });
      break;
    case 3:
      Object.assign(p, { bob: -1, ax: 6, bx: 8, aLift: 1, backDx: 0, frontDx: 0 });
      break;
    case 4:
      Object.assign(p, { ax: 10, bx: 4, backDx: -1, frontDx: 1, frontDy: -1 });
      break;
    case 5:
      Object.assign(p, { bob: -1, ax: 8, bx: 6, bLift: 1 });
      break;
    case 6:
      Object.assign(p, { bob: -1, ax: 5, bx: 9, aLift: 2, bLift: 1, armsUp: true });
      break;
    case 7:
      Object.assign(p, { ax: 4, bx: 10, armsUp: true, frontDx: 1, backDx: -1 });
      break;
    case 8:
      Object.assign(p, { hurt: true, lean: -1, armsUp: true });
      break;
    default:
  }
  return p;
}

export function humanoid(c: BuildCtx, kind: HumanoidKind): void {
  const g = c.g;
  const p = pose(c.f);
  const Y = 3 + p.bob;
  const L = p.lean;
  const eye = c.flat('#1d1b2e');
  const white = c.flat('#ffffff');
  let skin: number, body: number, legs: number, feet: number, arm: number;
  const thin = kind === 'skeleton';
  const robe = kind === 'wizard';
  switch (kind) {
    case 'knight':
      skin = c.ramp('#c9d1dc');
      body = skin;
      legs = c.ramp('#9aa5b8');
      feet = c.ramp('#5d6678');
      arm = skin;
      break;
    case 'wizard':
      skin = c.ramp('#f2c7a5');
      body = c.main;
      legs = c.main;
      feet = c.ramp('#4a3424');
      arm = c.main;
      break;
    case 'robot':
      skin = c.main;
      body = c.main;
      legs = c.ramp('#7d8597');
      feet = c.ramp('#4a5163');
      arm = c.ramp('#9aa3b5');
      break;
    case 'skeleton':
      skin = c.ramp('#ece6d6');
      body = skin;
      legs = skin;
      feet = skin;
      arm = skin;
      break;
    case 'zombie':
      skin = c.ramp('#8cbf6a');
      body = c.main;
      legs = c.ramp('#4b4a6b');
      feet = c.ramp('#3b2f2a');
      arm = skin;
      break;
    default:
      skin = c.ramp('#ffcfa0');
      body = c.main;
      legs = c.ramp('#3d405b');
      feet = c.ramp('#5b3a29');
      arm = c.main;
  }

  // ── back arm (behind the body, darker) ──
  g.p = 4;
  const zArms = kind === 'zombie';
  if (zArms) g.rect(9 + L, Y + 9 + (c.f % 2), 5, 2, arm, T_DARK);
  else if (p.armsUp) g.rect(3 + p.backDx + L, Y + 6, thin ? 1 : 2, 4, arm, T_DARK);
  else g.rect(3 + p.backDx + L + (thin ? 1 : 0), Y + 8 + p.backDy, thin ? 1 : 2, 4, arm, T_DARK);

  // ── legs ──
  g.p = 6;
  if (!robe) {
    for (const [lx, lift] of [[p.ax, p.aLift], [p.bx, p.bLift]] as const) {
      const top = 16, bottom = 18 - lift;
      if (thin) {
        g.rect(lx + 1, top, 1, bottom - top + 1, legs);
        g.rect(lx + 1, bottom, 2, 1, feet);
      } else {
        g.rect(lx, top, 2, bottom - top, legs);
        g.rect(lx, bottom, 3, 1, feet);
      }
    }
    g.bevel(6, false);
  } else {
    // feet peeking under the robe
    g.rect(p.ax, 18 - p.aLift, 3, 1, feet);
    g.rect(p.bx, 18 - p.bLift, 3, 1, feet);
  }

  // ── body ──
  g.p = 3;
  if (robe) {
    g.poly([5 + L, Y + 8, 11 + L, Y + 8, 13 + L, 18, 3 + L, 18], body);
    g.bevel(3, false);
    g.rect(7 + L, Y + 8, 2, 18 - Y - 8, body, T_DARK);
    g.rect(4 + L, 17, 9, 1, c.acc, T_LIGHT);
  } else if (thin) {
    g.rect(7 + L, Y + 8, 2, 5, body);
    g.rect(5 + L, Y + 8, 6, 1, body);
    g.rect(5 + L, Y + 10, 6, 1, body);
    g.rect(6 + L, Y + 12, 4, 1, body);
  } else {
    g.rect(5 + L, Y + 8, 6, 5, body);
    g.bevel(3, false);
    if (kind === 'hero') {
      g.rect(5 + L, Y + 11, 6, 1, c.ramp('#5b3a29'), T_BASE);
      g.px(8 + L, Y + 11, c.ramp('#ffd23f'), T_LIGHT);
    } else if (kind === 'knight') {
      g.rect(7 + L, Y + 8, 3, 5, c.main, T_BASE);
      g.rect(7 + L, Y + 8, 1, 5, c.main, T_LIGHT);
      g.px(8 + L, Y + 9, c.acc, T_LIGHT);
    } else if (kind === 'robot') {
      g.rect(6 + L, Y + 9, 4, 2, c.ramp('#2b2d42'), T_BASE);
      g.px(7 + L, Y + 9, c.acc, c.f % 2 ? T_SHINE : T_LIGHT);
      g.px(8 + L, Y + 10, c.ramp('#ff5d73'), T_LIGHT);
    } else if (kind === 'zombie') {
      g.erase(5 + L, Y + 12);
      g.erase(8 + L, Y + 12);
      g.px(6 + L, Y + 10, c.ramp('#7a4f4f'), T_DARK);
    }
  }

  // ── head ──
  g.p = 1;
  const hx = 4 + L, hy = Y;
  if (kind === 'robot') {
    g.rect(hx, hy + 1, 8, 7, skin);
    g.bevel(1);
    g.rect(hx + 3, hy + 3, 5, 2, c.ramp('#1b1e2e'), T_BASE);
    const glow = c.acc;
    g.rect(hx + 4, hy + 3, 3, 1, glow, T_SHINE);
    g.rect(hx + 4, hy + 4, 3, 1, glow, T_LIGHT);
    g.p = 7;
    g.rect(hx + 3, hy - 1, 1, 2, c.ramp('#7d8597'));
    g.px(hx + 3, hy - 2, glow, c.f % 2 ? T_SHINE : T_LIGHT);
  } else if (kind === 'skeleton') {
    g.rrect(hx, hy, 8, 7, skin);
    g.rect(hx + 2, hy + 7, 5, 1, skin);
    g.bevel(1);
    const sock = c.flat('#2a2433');
    g.rect(hx + 2, hy + 3, 2, 2, sock);
    g.rect(hx + 5, hy + 3, 2, 2, sock);
    if (c.f % 2 === 0) g.px(hx + 6, hy + 3, c.ramp('#ff5d73'), T_LIGHT);
    g.px(hx + 4, hy + 5, sock);
    for (let i = 0; i < 4; i++) g.px(hx + 2 + i, hy + 7, i % 2 ? sock : skin, T_LIGHT);
  } else {
    g.rrect(hx, hy, 8, 8, skin);
    g.bevel(1);
    // eyes (facing right)
    if (kind === 'knight') {
      g.rect(hx + 3, hy + 3, 5, 2, c.flat('#1d1b2e'));
      g.px(hx + 5, hy + 3, white);
      g.px(hx + 6, hy + 3, white);
    } else if (p.hurt) {
      g.px(hx + 4, hy + 4, eye);
      g.px(hx + 6, hy + 4, eye);
      g.px(hx + 5, hy + 6, eye);
    } else {
      const blink = c.f === 1;
      g.rect(hx + 4, hy + (blink ? 5 : 4), 1, blink ? 1 : 2, eye);
      g.rect(hx + 6, hy + (blink ? 5 : 4), 1, blink ? 1 : 2, eye);
      if (kind === 'zombie') {
        g.px(hx + 6, hy + 4, c.ramp('#ff3b3b'), T_LIGHT);
        g.rect(hx + 4, hy + 6, 3, 1, c.flat('#3b2433'));
      } else if (kind === 'hero') g.px(hx + 7, hy + 6, c.ramp('#ff8fa3'), T_BASE);
    }
  }

  // ── hair / headgear ──
  g.p = 2;
  if (kind === 'hero') {
    g.rect(hx, hy, 8, 2, c.acc);
    g.rect(hx, hy + 2, 3, 3, c.acc);
    g.rect(hx, hy + 5, 2, 1, c.acc);
    g.px(hx + 7, hy + 2, c.acc);
    g.px(hx + 4, hy - 1, c.acc);
    g.px(hx + 5, hy - 1, c.acc);
    g.erase(hx, hy);
    g.bevel(2);
  } else if (kind === 'knight') {
    g.rect(hx, hy, 8, 2, skin, T_LIGHT);
    g.px(hx + 1, hy, skin, T_SHINE);
    g.p = 7;
    g.rect(hx + 1, hy - 2, 3, 2, c.acc);
    g.rect(hx - 1, hy - 1, 2, 3, c.acc);
    g.bevel(7, false);
  } else if (kind === 'wizard') {
    g.poly([hx - 1, hy + 2, hx + 9, hy + 2, hx + 6, hy - 3, hx + 3, hy - 3], c.main);
    g.rect(hx - 1, hy + 1, 10, 2, c.main);
    g.bevel(2);
    g.rect(hx + 3, hy - 3, 2, 1, c.main, T_LIGHT);
    g.px(hx + 4, hy - 1, c.acc, T_SHINE);
    g.p = 7;
    const beard = c.ramp('#eceff4');
    g.rect(hx + 3, hy + 6, 5, 2, beard);
    g.rect(hx + 3, hy + 8, 4, 2, beard);
    g.rect(hx + 4, hy + 10, 2, 1, beard);
    g.bevel(7, false);
  } else if (kind === 'zombie') {
    g.rect(hx, hy, 8, 1, c.ramp('#3f4a3a'));
    g.rect(hx, hy + 1, 2, 2, c.ramp('#3f4a3a'));
    g.px(hx + 5, hy - 1, c.ramp('#3f4a3a'));
  }

  // ── front arm ──
  g.p = 5;
  if (zArms) {
    g.rect(10 + L, Y + 8 + ((c.f + 1) % 2), 5, 2, arm);
    g.px(14 + L, Y + 8 + ((c.f + 1) % 2), skin, T_LIGHT);
  } else if (p.armsUp) {
    g.rect(11 + p.frontDx + L, Y + 5, thin ? 1 : 2, 4, arm);
    g.px(11 + p.frontDx + L, Y + 4, skin);
  } else {
    g.rect(11 + p.frontDx + L, Y + 8 + p.frontDy, thin ? 1 : 2, 3, arm);
    g.rect(11 + p.frontDx + L, Y + 11 + p.frontDy, thin ? 1 : 2, 1, kind === 'knight' || kind === 'robot' ? arm : skin);
  }
  g.bevel(5, false);
  if (kind === 'wizard' && !p.armsUp) {
    // staff with a glowing tip
    g.p = 8;
    const sx = 13 + p.frontDx + L;
    g.rect(sx, Y + 4, 1, 15 - Y, c.ramp('#8b5a2b'));
    g.rect(sx - 1, Y + 2, 3, 2, c.acc, T_LIGHT);
    g.px(sx, Y + 2, c.acc, T_SHINE);
  }
}
