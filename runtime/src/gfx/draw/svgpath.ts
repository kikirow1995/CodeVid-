/**
 * Minimal, tolerant SVG path-data parser (M L H V C S Q T A Z, absolute + relative). Emits to a
 * sink with moveTo/lineTo/bezierCurveTo/quadraticCurveTo/closePath (arcs become cubics). Used to
 * flatten `path` shapes for trim; plain drawing uses the browser's Path2D.
 * Returns false if the data had an error (everything before the error is emitted, like browsers).
 */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  closePath(): void;
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

export function parseSvgPath(d: string, sink: PathSink): boolean {
  const n = d.length;
  let i = 0;

  const skip = () => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 44) i++;
      else break;
    }
  };
  const readNum = (): number | null => {
    skip();
    const start = i;
    if (d[i] === '+' || d[i] === '-') i++;
    let digits = false;
    while (i < n && isDigit(d.charCodeAt(i))) {
      i++;
      digits = true;
    }
    if (d[i] === '.') {
      i++;
      while (i < n && isDigit(d.charCodeAt(i))) {
        i++;
        digits = true;
      }
    }
    if (!digits) {
      i = start;
      return null;
    }
    if (d[i] === 'e' || d[i] === 'E') {
      const save = i;
      i++;
      if (d[i] === '+' || d[i] === '-') i++;
      let ed = false;
      while (i < n && isDigit(d.charCodeAt(i))) {
        i++;
        ed = true;
      }
      if (!ed) i = save;
    }
    const v = parseFloat(d.slice(start, i));
    return Number.isFinite(v) ? v : null;
  };
  const readFlag = (): number | null => {
    skip();
    const c = d[i];
    if (c === '0' || c === '1') {
      i++;
      return c === '1' ? 1 : 0;
    }
    return null;
  };

  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  // last control point (for S/T reflection) and which family produced it
  let lcx = 0;
  let lcy = 0;
  let last = '';
  let cmd = '';
  let started = false;

  while (true) {
    skip();
    if (i >= n) return true;
    const ch = d[i];
    if (/[a-zA-Z]/.test(ch)) {
      cmd = ch;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (started) sink.closePath();
        cx = sx;
        cy = sy;
        last = 'Z';
        continue;
      }
      if (!'MmLlHhVvCcSsQqTtAa'.includes(cmd)) return false;
    } else if (!cmd || cmd === 'Z' || cmd === 'z') {
      return false;
    }
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (cmd.toUpperCase()) {
      case 'M': {
        const x = readNum();
        const y = readNum();
        if (x === null || y === null) return false;
        cx = sx = ox + x;
        cy = sy = oy + y;
        sink.moveTo(cx, cy);
        started = true;
        cmd = rel ? 'l' : 'L';
        last = 'M';
        break;
      }
      case 'L': {
        const x = readNum();
        const y = readNum();
        if (x === null || y === null) return false;
        cx = ox + x;
        cy = oy + y;
        sink.lineTo(cx, cy);
        last = 'L';
        break;
      }
      case 'H': {
        const x = readNum();
        if (x === null) return false;
        cx = ox + x;
        sink.lineTo(cx, cy);
        last = 'L';
        break;
      }
      case 'V': {
        const y = readNum();
        if (y === null) return false;
        cy = oy + y;
        sink.lineTo(cx, cy);
        last = 'L';
        break;
      }
      case 'C': {
        const a = [readNum(), readNum(), readNum(), readNum(), readNum(), readNum()];
        if (a.some((v) => v === null)) return false;
        const [x1, y1, x2, y2, x, y] = a as number[];
        sink.bezierCurveTo(ox + x1, oy + y1, ox + x2, oy + y2, ox + x, oy + y);
        lcx = ox + x2;
        lcy = oy + y2;
        cx = ox + x;
        cy = oy + y;
        last = 'C';
        break;
      }
      case 'S': {
        const a = [readNum(), readNum(), readNum(), readNum()];
        if (a.some((v) => v === null)) return false;
        const [x2, y2, x, y] = a as number[];
        const r1x = last === 'C' ? 2 * cx - lcx : cx;
        const r1y = last === 'C' ? 2 * cy - lcy : cy;
        sink.bezierCurveTo(r1x, r1y, ox + x2, oy + y2, ox + x, oy + y);
        lcx = ox + x2;
        lcy = oy + y2;
        cx = ox + x;
        cy = oy + y;
        last = 'C';
        break;
      }
      case 'Q': {
        const a = [readNum(), readNum(), readNum(), readNum()];
        if (a.some((v) => v === null)) return false;
        const [x1, y1, x, y] = a as number[];
        sink.quadraticCurveTo(ox + x1, oy + y1, ox + x, oy + y);
        lcx = ox + x1;
        lcy = oy + y1;
        cx = ox + x;
        cy = oy + y;
        last = 'Q';
        break;
      }
      case 'T': {
        const x = readNum();
        const y = readNum();
        if (x === null || y === null) return false;
        const qx = last === 'Q' ? 2 * cx - lcx : cx;
        const qy = last === 'Q' ? 2 * cy - lcy : cy;
        sink.quadraticCurveTo(qx, qy, ox + x, oy + y);
        lcx = qx;
        lcy = qy;
        cx = ox + x;
        cy = oy + y;
        last = 'Q';
        break;
      }
      case 'A': {
        const rx = readNum();
        const ry = readNum();
        const rot = readNum();
        const large = readFlag();
        const sweep = readFlag();
        const x = readNum();
        const y = readNum();
        if (rx === null || ry === null || rot === null || large === null || sweep === null || x === null || y === null) return false;
        arcToBeziers(sink, cx, cy, rx, ry, (rot * Math.PI) / 180, large, sweep, ox + x, oy + y);
        cx = ox + x;
        cy = oy + y;
        last = 'A';
        break;
      }
      default:
        return false;
    }
  }
}

/** SVG endpoint arc → cubic Béziers (SVG 1.1 implementation notes F.6.5). */
function arcToBeziers(
  sink: PathSink,
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  phi: number,
  large: number,
  sweep: number,
  x2: number,
  y2: number,
): void {
  if (x1 === x2 && y1 === y2) return;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx < 1e-9 || ry < 1e-9) {
    sink.lineTo(x2, y2);
    return;
  }
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  let numer = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  if (numer < 0) numer = 0;
  let coef = Math.sqrt(numer / (rx2 * y1p * y1p + ry2 * x1p * x1p || 1));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const ccx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const ccy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    let a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) a = -a;
    return a;
  };
  const theta1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dtheta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dtheta > 0) dtheta -= Math.PI * 2;
  else if (sweep && dtheta < 0) dtheta += Math.PI * 2;
  const segs = Math.max(1, Math.ceil(Math.abs(dtheta) / (Math.PI / 2) - 1e-9));
  const delta = dtheta / segs;
  const t = (4 / 3) * Math.tan(delta / 4);
  const map = (px: number, py: number, out: number[]) => {
    out.push(ccx + rx * px * cosPhi - ry * py * sinPhi, ccy + rx * px * sinPhi + ry * py * cosPhi);
  };
  let th = theta1;
  for (let s = 0; s < segs; s++) {
    const c1 = Math.cos(th);
    const s1 = Math.sin(th);
    const c2 = Math.cos(th + delta);
    const s2 = Math.sin(th + delta);
    const p: number[] = [];
    map(c1 - t * s1, s1 + t * c1, p);
    map(c2 + t * s2, s2 - t * c2, p);
    map(c2, s2, p);
    sink.bezierCurveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
    th += delta;
  }
}
