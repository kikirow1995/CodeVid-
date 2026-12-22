/**
 * Math.random, seeded. A check, a seek and an export are all fresh runs of the piece, so real
 * randomness would show a different picture each time. The stream is separate from CV.random
 * (calls to one never shift the other); crypto.getRandomValues stays truly random.
 */
import { projectCaller, type StackFrame } from './diagnostics';
import { SeededRng } from './rng';

/** Reading a stack costs far more than a random number: look at the first calls, then at a sample. */
const CHECK_FIRST = 60;
const CHECK_EVERY = 97;
const MAX_CHECKS = 400;

/** `onProjectUse` is called once, with the first call site found in the project's own code. */
export function seedMathRandom(seed: number, onProjectUse: (site: StackFrame) => void): void {
  const rng = new SeededRng(`${seed}:Math.random`);
  let calls = 0;
  let checks = 0;
  const random = function random(): number {
    if (checks < MAX_CHECKS && (calls < CHECK_FIRST || calls % CHECK_EVERY === 0)) {
      checks++;
      const site = projectCaller(new Error().stack);
      if (site) {
        checks = MAX_CHECKS;
        onProjectUse(site);
      }
    }
    calls++;
    return rng.next();
  };
  try {
    Object.defineProperty(Math, 'random', { value: random, configurable: true, writable: true });
  } catch {
    /* locked down: leave the browser's */
  }
}
