// core-errors.js — deliberate mistakes, to check that the runtime reports them (cv:error / cv:log
// with file + line, folded counts) while the piece keeps running and rendering.
CV.stage({ aspect: '16:9', background: '#140b12' });
CV.duration(4);

const S = CV.current;
const state = { pulse: 0 };

// 1. A start callback that throws (kind 'start') — the piece still starts.
CV.start(() => {
  throw new Error('start callback failed on purpose');
});

// 2. Missing asset: rejects with a message listing the project's assets (and is recorded in info.assetsMissing).
CV.load.image('missing-hero.png').catch((err) => console.warn('expected:', err.message));

// 3. Unknown ease name: warns once, falls back to the default ease.
CV.tween(state, { pulse: 1 }, { duration: 1, ease: 'superBounce', repeat: -1, yoyo: true });

// 4. A timer whose callback throws (reported, other timers keep running).
CV.after(0.5, () => {
  const missing = null;
  return missing.value;
});

// 5. console.error and an unhandled promise rejection.
CV.after(1, () => console.error('custom console.error message'));
CV.after(1.5, () => {
  Promise.reject(new Error('async failure nobody caught'));
});

// 6. A draw handler that throws every frame after t = 2 s: reported once, then only counted.
CV.onDraw((ctx, t) => {
  if (t > 2) undefinedFunctionCall(t);
}, 50);

// The visible part keeps drawing regardless.
CV.onDraw((ctx, t) => {
  const r = 160 + state.pulse * 60;
  const g = ctx.createRadialGradient(S.cx, S.cy, 0, S.cx, S.cy, r * 1.8);
  g.addColorStop(0, '#ff6b6b');
  g.addColorStop(0.5, 'rgba(255, 107, 107, 0.35)');
  g.addColorStop(1, 'rgba(255, 107, 107, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(S.cx, S.cy, r * 1.8, 0, CV.math.TAU);
  ctx.fill();
  ctx.fillStyle = '#ffe9e9';
  ctx.font = '700 64px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Errors are reported, the show goes on', S.cx, S.height - 150);
  ctx.font = '500 34px ui-monospace, Menlo, monospace';
  ctx.fillStyle = 'rgba(255, 233, 233, 0.6)';
  ctx.fillText(`t = ${t.toFixed(2)} s`, S.cx, S.height - 90);
});
