// core-dom.js — a DOM/CSS-only piece (no canvas): CSS keyframe animations with staggered delays.
// In headless/export the runtime drives document.getAnimations() from the engine clock, so these
// CSS animations are frame-exact, and captures fall back to a DOM snapshot (SVG foreignObject).
const css = `
  .card { position: fixed; inset: 0; display: grid; place-items: center; overflow: hidden;
    background: radial-gradient(120% 90% at 20% 10%, #1d2a5c 0%, #0b0f22 55%, #06070f 100%);
    font-family: "Inter", "Helvetica Neue", "Segoe UI", Arial, sans-serif; color: #f4f1ff; }
  .blob { position: absolute; width: 46vmin; height: 46vmin; border-radius: 50%; filter: blur(2px); opacity: .85;
    animation: drift 6s ease-in-out infinite alternate; }
  .b1 { left: 8%; top: 12%; background: radial-gradient(circle at 35% 35%, #ff7aa8, #b8326c 60%, transparent 70%); }
  .b2 { right: 6%; bottom: 6%; background: radial-gradient(circle at 40% 40%, #7cc4ff, #3352d6 60%, transparent 70%);
    animation-duration: 7s; animation-delay: -2s; }
  .b3 { left: 46%; top: 58%; width: 26vmin; height: 26vmin;
    background: radial-gradient(circle at 40% 40%, #ffe08a, #f08a24 60%, transparent 70%); animation-duration: 5s; }
  @keyframes drift { from { transform: translate(0, 0) scale(1); } to { transform: translate(6vmin, -4vmin) scale(1.12); } }
  .title { position: relative; display: flex; gap: .04em; font-weight: 800; font-size: 15vmin; letter-spacing: -.02em;
    text-shadow: 0 .06em .18em rgba(0, 0, 0, .45); }
  .title span { display: inline-block; opacity: 0; transform: translateY(.5em) rotate(8deg);
    animation: rise .9s cubic-bezier(.2, 1.4, .4, 1) forwards; }
  @keyframes rise { to { opacity: 1; transform: none; } }
  .sub { position: absolute; top: 64%; font-size: 3.4vmin; letter-spacing: .3em; text-transform: uppercase;
    color: #b9c4ff; opacity: 0; animation: fade 1s ease-out 1.3s forwards; }
  @keyframes fade { from { opacity: 0; transform: translateY(1.5vmin); } to { opacity: .9; transform: none; } }
  .bar { position: absolute; left: 10%; right: 10%; bottom: 9%; height: .8vmin; border-radius: 1vmin;
    background: rgba(255, 255, 255, .12); overflow: hidden; }
  .bar i { position: absolute; inset: 0; transform-origin: left; transform: scaleX(0);
    background: linear-gradient(90deg, #ff7aa8, #ffe08a, #7cc4ff); animation: fill 6s linear forwards; }
  @keyframes fill { to { transform: scaleX(1); } }
`;
const style = document.createElement('style');
style.textContent = css;
document.head.appendChild(style);

const card = document.createElement('div');
card.className = 'card';
card.innerHTML =
  '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div>' +
  '<div class="title">' +
  [...'Hello DOM'].map((ch, i) => `<span style="animation-delay:${(0.15 + i * 0.07).toFixed(2)}s">${ch === ' ' ? '&nbsp;' : ch}</span>`).join('') +
  '</div><div class="sub">css keyframes · virtual time</div><div class="bar"><i></i></div>';
document.body.appendChild(card);

// Optional: tell the app how long the piece is (enables scrubbing and auto-length export).
if (window.CV) CV.duration(6);
