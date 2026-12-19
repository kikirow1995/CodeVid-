/** Step 1: one punchy line and three living example cards (pure CSS animation; still frames with reduced motion). */
import { Clapperboard, Film, Gamepad2 } from 'lucide-preact';
import { BrandMark } from '../shell/Brand';

export function WelcomeStep() {
  return (
    <div class="ob-step ob-welcome">
      <BrandMark size={52} class="ob-welcome__mark" />
      <h1 class="ob-title" tabIndex={-1}>
        Describe it.
        <br />
        <span class="ob-title__accent">Claude brings it to life.</span>
      </h1>
      <p class="ob-lead">Videos, games, movies and 3D worlds, written, animated, scored and tested by a team of AI agents, right on your phone.</p>
      <div class="ob-fan" aria-label="Examples of what you can make" role="img">
        <VideoCard />
        <GameCard />
        <MovieCard />
      </div>
    </div>
  );
}

function VideoCard() {
  return (
    <div class="ob-ex ob-ex--video" aria-hidden="true">
      <span class="ob-ex__streak" />
      <span class="ob-ex__streak ob-ex__streak--2" />
      <span class="ob-ex__words">
        <span>BASS</span>
        <span>DROP</span>
        <span>NOW</span>
      </span>
      <span class="ob-ex__timeline">
        <span />
      </span>
      <span class="ob-ex__tag">
        <Clapperboard size={12} />
        Video
      </span>
    </div>
  );
}

function GameCard() {
  return (
    <div class="ob-ex ob-ex--game" aria-hidden="true">
      <span class="ob-ex__hills ob-ex__hills--far" />
      <span class="ob-ex__hills" />
      <span class="ob-ex__ground" />
      <span class="ob-ex__fly ob-ex__fly--1" />
      <span class="ob-ex__fly ob-ex__fly--2" />
      <span class="ob-ex__fly ob-ex__fly--3" />
      <span class="ob-ex__hero" />
      <span class="ob-ex__score">★ 12</span>
      <span class="ob-ex__tag">
        <Gamepad2 size={12} />
        Game
      </span>
    </div>
  );
}

function MovieCard() {
  return (
    <div class="ob-ex ob-ex--movie" aria-hidden="true">
      <span class="ob-ex__sun" />
      <span class="ob-ex__beam" />
      <span class="ob-ex__tower" />
      <span class="ob-ex__sea" />
      <span class="ob-ex__whale" />
      <span class="ob-ex__subtitle">"You came back."</span>
      <span class="ob-ex__bars" />
      <span class="ob-ex__tag">
        <Film size={12} />
        Movie
      </span>
    </div>
  );
}
