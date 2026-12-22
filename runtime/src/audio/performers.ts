/** One entry point that turns any record into a performer (live or offline). */
import { AmbiencePerformer } from './ambience/perform';
import { MusicPerformer } from './music/track';
import { OneShot } from './one-shot';
import { BufferPlayer, type PerfEnv, type Performer } from './perform';
import type { Rec } from './records';

export function createPerformer(env: PerfEnv, rec: Rec, from: number): Performer | null {
  const start = Math.max(from, rec.from);
  try {
    switch (rec.kind) {
      case 'music':
        return new MusicPerformer(env, rec, start);
      case 'ambience':
        return new AmbiencePerformer(env, rec, start);
      case 'sfx':
      case 'tone':
        return new OneShot(env, rec, start);
      case 'buffer':
        return rec.buffer ? new BufferPlayer(env, rec, start) : null;
      case 'speech':
        // Device speech is spoken by the voice module (preview only) and never rendered.
        return null;
    }
  } catch (err) {
    env.warn('perform:' + rec.kind, `could not play a ${rec.kind} sound (${String(err)})`);
    return null;
  }
}
