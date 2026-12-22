// Animated infographic: draw-on line chart, counting number, camera push-in (light style)
CV.style.apply('minimal');                      // paper look; text defaults to the style's ink
CV.stage({ aspect: '16:9' });
CV.duration(9);
const { accent } = CV.style.current;
const data = [12, 18, 15, 27, 34, 31, 46, 58];
const pts = data.map((v, i) => ({ x: 300 + i * 190, y: 900 - v * 10 }));

// World-layer nodes move with CV.camera; CV.onDraw / ui-layer text stay put.
CV.node(() => {
  for (let v = 0; v <= 60; v += 20) CV.draw.line(240, 900 - v * 10, 1700, 900 - v * 10, { stroke: '#e3e1da', lineWidth: 2 });
}, { layer: 'world', z: -1 });
const chart = CV.shape('path', { x: 0, y: 0, d: 'M' + pts.map((p) => `${p.x} ${p.y}`).join(' L'),
  trim: 0, style: { stroke: accent, lineWidth: 10, lineJoin: 'round', lineCap: 'round' } });   // trim 0→1 draws it on
const dots = pts.map((p) => CV.shape('circle', { x: p.x, y: p.y, r: 14, scale: 0, style: { fill: accent } }));
const counter = { v: 0 };

CV.timeline({ start: 0.8 })
  .to(chart, { trim: 1 }, { duration: 3, ease: 'inOutCubic' })
  .stagger(dots, { scale: 1 }, { each: 0.37, duration: 0.4, ease: 'outBack', at: 0 })
  .to(counter, { v: 58 }, { duration: 3, ease: 'outCubic', at: 0 })
  .to(CV.camera, { zoom: 1.35, x: 1450, y: 420 }, { duration: 2.2, ease: 'inOutSine', at: 4 });

CV.text.create('Monthly active users', { x: 120, y: 120, align: 'left', size: 64, effect: 'slideUp', at: 0.3 });
CV.onDraw(() => CV.draw.text(`${Math.round(counter.v)}k`, 1800, 120, { align: 'right', size: 120, weight: 800, color: accent }));
CV.text.create('+383% in 8 months', { y: 1000, size: 56, effect: 'highlight', at: 6.6 });
CV.audio.music({ mood: 'calm', genre: 'piano', duration: 9 });
