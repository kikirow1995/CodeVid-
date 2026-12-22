/**
 * Movie module: CV.character (procedural cartoon characters) and CV.movie (declarative scene
 * composer with voice-driven timing, transitions, captions, music and ambience).
 */
import type { CVApi, Movie } from '../api';
import type { Kernel } from '../kernel';
import { createCharacter } from './character';
import { MovieRuntime } from './composer/movie';
import { createWarn } from './util/validate';

/** Returned if a movie cannot be built at all, so project code keeps running. */
function inertMovie(): Movie {
  return { duration: 0, scenes: [], sceneIndex: -1, on: () => () => undefined, get: () => undefined, destroy: () => undefined };
}

export function installMovie(k: Kernel): void {
  const warn = createWarn((msg) => k.log('warn', msg), '[CV]');
  let current: MovieRuntime | null = null;

  const character: CVApi['character'] = (spec, opts) => {
    try {
      return createCharacter(k, spec, opts, warn);
    } catch (err) {
      // A spec that breaks the builder still yields a (default) character.
      k.reportError(err, 'runtime');
      return createCharacter(k, {}, opts, warn);
    }
  };

  const movie: CVApi['movie'] = (spec) => {
    if (current) {
      warn('movie-twice', 'CV.movie: called more than once — the previous movie was replaced by the new one.');
      current.destroy();
      current = null;
    }
    try {
      current = new MovieRuntime(k, spec, warn);
      return current;
    } catch (err) {
      k.reportError(err, 'runtime');
      return inertMovie();
    }
  };

  k.define('character', character);
  k.define('movie', movie);
}
