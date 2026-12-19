// Smoke test used by the harness before modules exist: plain canvas drawing, no CV calls.
const c = document.createElement('canvas');
c.width = 320; c.height = 180;
document.body.appendChild(c);
const ctx = c.getContext('2d');
ctx.fillStyle = '#ff4f3f';
ctx.fillRect(20, 20, 120, 80);
console.log('smoke ok');
