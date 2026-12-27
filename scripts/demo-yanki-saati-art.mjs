import { crc32, deflateSync } from 'node:zlib';

function pngChunk(type, data) {
  const tag = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tag, data]);
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  body.copy(output, 4);
  output.writeUInt32BE(crc32(body), 8 + data.length);
  return output;
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const dstRow = y * (1 + width * 4);
    raw[dstRow] = 0;
    rgba.copy(raw, dstRow + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function hex(color, alpha = 1) {
  const clean = color.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    alpha,
  ];
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class Surface {
  constructor(width, height) {
    this.w = width;
    this.h = height;
    this.buf = Buffer.alloc(width * height * 4);
  }

  blendPixel(x, y, r, g, b, a) {
    if (a <= 0 || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    const srcA = clamp(a, 0, 1);
    const invA = 1 - srcA;
    this.buf[i] = Math.round(r * srcA + this.buf[i] * invA);
    this.buf[i + 1] = Math.round(g * srcA + this.buf[i + 1] * invA);
    this.buf[i + 2] = Math.round(b * srcA + this.buf[i + 2] * invA);
    this.buf[i + 3] = 255;
  }

  linearGradient(x0, y0, x1, y1, stops) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy || 1;
    for (let y = 0; y < this.h; y += 1) {
      for (let x = 0; x < this.w; x += 1) {
        const t = clamp(((x - x0) * dx + (y - y0) * dy) / lenSq, 0, 1);
        let c = stops[stops.length - 1][1];
        for (let s = 0; s < stops.length - 1; s += 1) {
          const [t0, c0] = stops[s];
          const [t1, c1] = stops[s + 1];
          if (t >= t0 && t <= t1) {
            const u = (t - t0) / (t1 - t0 || 1);
            c = [
              c0[0] + (c1[0] - c0[0]) * u,
              c0[1] + (c1[1] - c0[1]) * u,
              c0[2] + (c1[2] - c0[2]) * u,
              c0[3] + (c1[3] - c0[3]) * u,
            ];
            break;
          }
        }
        const i = (y * this.w + x) * 4;
        this.buf[i] = Math.round(c[0]);
        this.buf[i + 1] = Math.round(c[1]);
        this.buf[i + 2] = Math.round(c[2]);
        this.buf[i + 3] = 255;
      }
    }
  }

  radialGlow(cx, cy, radius, stops) {
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(this.w - 1, Math.ceil(cx + radius));
    const minY = Math.max(0, Math.floor(cy - radius));
    const maxY = Math.min(this.h - 1, Math.ceil(cy + radius));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const t = Math.hypot(x - cx, y - cy) / radius;
        if (t > 1) continue;
        let c = stops[stops.length - 1][1];
        for (let s = 0; s < stops.length - 1; s += 1) {
          const [t0, c0] = stops[s];
          const [t1, c1] = stops[s + 1];
          if (t >= t0 && t <= t1) {
            const u = (t - t0) / (t1 - t0 || 1);
            c = [
              c0[0] + (c1[0] - c0[0]) * u,
              c0[1] + (c1[1] - c0[1]) * u,
              c0[2] + (c1[2] - c0[2]) * u,
              c0[3] + (c1[3] - c0[3]) * u,
            ];
            break;
          }
        }
        this.blendPixel(x, y, c[0], c[1], c[2], c[3]);
      }
    }
  }

  fillRect(x, y, w, h, color) {
    const [r, g, b, a] = color;
    const minX = Math.max(0, Math.floor(x));
    const maxX = Math.min(this.w - 1, Math.ceil(x + w));
    const minY = Math.max(0, Math.floor(y));
    const maxY = Math.min(this.h - 1, Math.ceil(y + h));
    for (let py = minY; py <= maxY; py += 1) {
      const covY = clamp(Math.min(py + 1, y + h) - Math.max(py, y), 0, 1);
      for (let px = minX; px <= maxX; px += 1) {
        const covX = clamp(Math.min(px + 1, x + w) - Math.max(px, x), 0, 1);
        this.blendPixel(px, py, r, g, b, a * covX * covY);
      }
    }
  }

  strokeRect(x, y, w, h, width, color) {
    this.line(x, y, x + w, y, width, color);
    this.line(x + w, y, x + w, y + h, width, color);
    this.line(x + w, y + h, x, y + h, width, color);
    this.line(x, y + h, x, y, width, color);
  }

  fillCircle(cx, cy, radius, color) {
    const [r, g, b, a] = color;
    const minX = Math.max(0, Math.floor(cx - radius - 1.5));
    const maxX = Math.min(this.w - 1, Math.ceil(cx + radius + 1.5));
    const minY = Math.max(0, Math.floor(cy - radius - 1.5));
    const maxY = Math.min(this.h - 1, Math.ceil(cy + radius + 1.5));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const dist = Math.hypot(x - cx, y - cy);
        const cov = clamp(radius + 0.6 - dist, 0, 1);
        if (cov > 0) this.blendPixel(x, y, r, g, b, a * cov);
      }
    }
  }

  fillEllipse(cx, cy, rx, ry, color) {
    const [r, g, b, a] = color;
    const minX = Math.max(0, Math.floor(cx - rx - 1.5));
    const maxX = Math.min(this.w - 1, Math.ceil(cx + rx + 1.5));
    const minY = Math.max(0, Math.floor(cy - ry - 1.5));
    const maxY = Math.min(this.h - 1, Math.ceil(cy + ry + 1.5));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const norm = Math.hypot((x - cx) / rx, (y - cy) / ry);
        const cov = clamp((1 - norm) * Math.min(rx, ry) + 0.6, 0, 1);
        if (cov > 0) this.blendPixel(x, y, r, g, b, a * cov);
      }
    }
  }

  strokeCircle(cx, cy, radius, lineWidth, color, dashCount = 0) {
    const [r, g, b, a] = color;
    const half = lineWidth / 2;
    const minX = Math.max(0, Math.floor(cx - radius - half - 1.5));
    const maxX = Math.min(this.w - 1, Math.ceil(cx + radius + half + 1.5));
    const minY = Math.max(0, Math.floor(cy - radius - half - 1.5));
    const maxY = Math.min(this.h - 1, Math.ceil(cy + radius + half + 1.5));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const dist = Math.abs(Math.hypot(x - cx, y - cy) - radius);
        const cov = clamp(half + 0.7 - dist, 0, 1);
        if (cov <= 0) continue;
        if (dashCount > 0) {
          const ang = (Math.atan2(y - cy, x - cx) + Math.PI * 2) % (Math.PI * 2);
          const seg = ((ang / (Math.PI * 2)) * dashCount) % 1;
          if (seg > 0.56) continue;
        }
        this.blendPixel(x, y, r, g, b, a * cov);
      }
    }
  }

  line(x0, y0, x1, y1, width, color, dashLen = 0, gapLen = 0) {
    const [r, g, b, a] = color;
    const half = width / 2;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy || 1;
    const len = Math.sqrt(lenSq);
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - half - 2));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1) + half + 2));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - half - 2));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1) + half + 2));
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const t = clamp(((x - x0) * dx + (y - y0) * dy) / lenSq, 0, 1);
        const px = x0 + dx * t;
        const py = y0 + dy * t;
        const dist = Math.hypot(x - px, y - py);
        const cov = clamp(half + 0.65 - dist, 0, 1);
        if (cov <= 0) continue;
        if (dashLen > 0) {
          const pos = (t * len) % (dashLen + gapLen);
          if (pos > dashLen) continue;
        }
        this.blendPixel(x, y, r, g, b, a * cov);
      }
    }
  }

  static pointInPoly(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const xi = pts[i][0];
      const yi = pts[i][1];
      const xj = pts[j][0];
      const yj = pts[j][1];
      const intersect =
        yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  fillPoly(pts, color) {
    const [r, g, b, a] = color;
    let minX = this.w;
    let maxX = 0;
    let minY = this.h;
    let maxY = 0;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    minX = Math.max(0, Math.floor(minX - 1));
    maxX = Math.min(this.w - 1, Math.ceil(maxX + 1));
    minY = Math.max(0, Math.floor(minY - 1));
    maxY = Math.min(this.h - 1, Math.ceil(maxY + 1));
    const offsets = [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.25, 0.75],
      [0.75, 0.75],
    ];
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        let hits = 0;
        for (const [ox, oy] of offsets) {
          if (Surface.pointInPoly(x + ox, y + oy, pts)) hits += 1;
        }
        if (hits > 0) this.blendPixel(x, y, r, g, b, a * (hits / 4));
      }
    }
  }

  strokePoly(pts, width, color, closed = true) {
    const count = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      this.line(a[0], a[1], b[0], b[1], width, color);
    }
  }

  arch(leftX, rightX, archY, floorY, fill, stroke) {
    const cx = (leftX + rightX) / 2;
    const r = (rightX - leftX) / 2;
    const pts = [[leftX, floorY], [leftX, archY]];
    for (let i = 0; i <= 24; i += 1) {
      const a = Math.PI + (i / 24) * Math.PI;
      pts.push([cx + Math.cos(a) * r, archY + Math.sin(a) * r]);
    }
    pts.push([rightX, floorY]);
    if (fill) this.fillPoly(pts, fill);
    if (stroke) this.strokePoly(pts, 1.8, stroke, true);
  }

  gear(cx, cy, rOuter, rInner, teeth, angle, fill, stroke, hubRadius) {
    const pts = [];
    const step = (Math.PI * 2) / (teeth * 2);
    for (let i = 0; i < teeth * 2; i += 1) {
      const r = i % 2 === 0 ? rOuter : rInner;
      const a = angle + i * step;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    if (fill) this.fillPoly(pts, fill);
    if (stroke) this.strokePoly(pts, 2, stroke, true);
    if (hubRadius > 0) {
      this.strokeCircle(cx, cy, rInner * 0.72, 1.5, hex('#f2b84b', 0.38));
      for (let s = 0; s < 4; s += 1) {
        const a = angle + (s * Math.PI) / 2;
        this.line(
          cx + Math.cos(a) * hubRadius,
          cy + Math.sin(a) * hubRadius,
          cx + Math.cos(a) * (rInner * 0.72),
          cy + Math.sin(a) * (rInner * 0.72),
          1.5,
          hex('#f2b84b', 0.38),
        );
      }
      this.fillCircle(cx, cy, hubRadius, hex('#16141c', 1));
      this.strokeCircle(cx, cy, hubRadius, 2, hex('#e8502c', 1));
    }
  }

  character(x, y, scale, colorHex, alpha) {
    const color = hex(colorHex, alpha);
    this.radialGlow(x, y - 24 * scale, 36 * scale, [
      [0, hex(colorHex, alpha * 0.28)],
      [1, hex(colorHex, 0)],
    ]);
    this.fillCircle(x, y - 48 * scale, 11 * scale, color);
    this.fillPoly(
      [
        [x - 9 * scale, y - 35 * scale],
        [x + 9 * scale, y - 35 * scale],
        [x + 13 * scale, y],
        [x - 13 * scale, y],
      ],
      color,
    );
  }

  quadCurve(p0, p1, p2, width, color, dashEvery = 0) {
    const steps = 40;
    for (let i = 0; i < steps; i += 1) {
      if (dashEvery > 0 && i % dashEvery >= Math.floor(dashEvery / 2)) continue;
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const q = (t) => [
        (1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
        (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1],
      ];
      const a = q(t0);
      const b = q(t1);
      this.line(a[0], a[1], b[0], b[1], width, color);
    }
  }

  toPng() {
    return encodePng(this.w, this.h, this.buf);
  }
}

const W = 640;
const H = 400;
const sx = W / 800;
const sy = H / 500;

export function makeYankiSaatiCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, W, H, [
    [0, hex('#131624')],
    [0.56, hex('#201820')],
    [1, hex('#301c15')],
  ]);
  s.radialGlow(545 * sx, 228 * sy, 320 * sx, [
    [0, hex('#f5a642', 0.56)],
    [0.58, hex('#e8502c', 0.16)],
    [1, hex('#131624', 0)],
  ]);

  // Orbital rings and horizon
  s.strokeCircle(545 * sx, 228 * sy, 214 * sx, 1.4, hex('#f2b84b', 0.2), 34);
  s.strokeCircle(545 * sx, 228 * sy, 264 * sx, 1.0, hex('#f2b84b', 0.14));
  s.line(0, 398 * sy, W, 398 * sy, 1.8, hex('#f2b84b', 0.35));

  // Secondary & primary clockwork gears
  s.gear(248 * sx, 336 * sy, 94 * sx, 80 * sx, 12, 0.2, hex('#2b2126', 0.9), hex('#c97d3b', 0.62), 0);
  s.fillCircle(248 * sx, 336 * sy, 28 * sx, hex('#171620', 0.92));
  s.strokeCircle(248 * sx, 336 * sy, 28 * sx, 1.8, hex('#f2b84b', 0.52));
  s.gear(545 * sx, 228 * sy, 152 * sx, 132 * sx, 18, 0.08, hex('#241c1f'), hex('#f2b84b'), 54 * sx);
  s.strokeCircle(545 * sx, 228 * sy, 56 * sx, 1.8, hex('#f2b84b', 0.8), 16);

  // Clock hands
  s.line(545 * sx, 228 * sy, 545 * sx, 146 * sy, 3.6, hex('#f7e3b5'));
  s.line(545 * sx, 228 * sy, 608 * sx, 262 * sy, 3.0, hex('#f05a32'));
  s.fillCircle(545 * sx, 228 * sy, 7.5, hex('#f7e3b5'));

  // Three echo silhouettes
  s.character(132 * sx, 396 * sy, 1.05, '#f2b84b', 0.28);
  s.character(194 * sx, 396 * sy, 1.05, '#f05a32', 0.56);
  s.character(256 * sx, 396 * sy, 1.12, '#fff4d6', 1.0);

  return s.toPng();
}

export function makeYankiSaatiScreenshot(variant) {
  const s = new Surface(W, H);

  if (variant === 1) {
    // Oda 1: Ağırlık plakası, balkon ve karşı ağırlıklı tunç kapı
    s.linearGradient(0, 0, W, H, [
      [0, hex('#141825')],
      [1, hex('#2b1b15')],
    ]);
    s.arch(70 * sx, 290 * sx, 175 * sy, 420 * sy, hex('#1a1d2b'), hex('#c88d48', 0.24));
    s.arch(460 * sx, 750 * sx, 150 * sy, 420 * sy, hex('#1d1820'), hex('#c88d48', 0.24));
    s.fillPoly(
      [[150 * sx, 0], [320 * sx, 0], [440 * sx, 420 * sy], [110 * sx, 420 * sy]],
      hex('#ffd585', 0.16),
    );
    s.fillRect(0, 255 * sy, 295 * sx, 22 * sy, hex('#2c2429'));
    s.strokeRect(0, 255 * sy, 295 * sx, 22 * sy, 1.5, hex('#d49345', 0.52));
    s.fillRect(0, 405 * sy, W, 95 * sy, hex('#171419'));
    s.line(0, 405 * sy, W, 405 * sy, 2.2, hex('#e4a950', 0.58));

    s.gear(500 * sx, 128 * sy, 58 * sx, 48 * sx, 10, 0.25, hex('#2a2024'), hex('#d88f3d'), 16 * sx);
    s.gear(635 * sx, 190 * sy, 96 * sx, 82 * sx, 14, -0.1, hex('#221b1e'), hex('#f2b84b'), 30 * sx);

    // Counterweight chain & door
    s.line(458 * sx, 0, 458 * sx, 268 * sy, 2.2, hex('#d49c54'), 6, 4);
    s.fillRect(444 * sx, 268 * sy, 28 * sx, 137 * sy, hex('#3a2822'));
    s.strokeRect(444 * sx, 268 * sy, 28 * sx, 137 * sy, 2.0, hex('#f05a32'));
    s.line(458 * sx, 278 * sy, 458 * sx, 395 * sy, 1.6, hex('#f2b84b', 0.55));

    // Pressure plate + echo
    s.radialGlow(236 * sx, 396 * sy, 56 * sx, [
      [0, hex('#f2b84b', 0.34)],
      [1, hex('#f2b84b', 0)],
    ]);
    s.fillRect(195 * sx, 397 * sy, 82 * sx, 9 * sy, hex('#f2b84b'));
    s.character(236 * sx, 396 * sy, 1.0, '#f2b84b', 0.88);

    // Dashed trail & player on balcony
    s.quadCurve([155 * sx, 215 * sy], [295 * sx, 255 * sy], [400 * sx, 360 * sy], 2.0, hex('#f05a32', 0.52), 4);
    s.character(155 * sx, 254 * sy, 1.02, '#fff3d6', 1.0);
    return s.toPng();
  }

  if (variant === 2) {
    // Oda 2: Dev sarkaç köprüsü ve üç yankı adımı
    s.linearGradient(0, 0, 0, H, [
      [0, hex('#11131e')],
      [0.6, hex('#221922')],
      [1, hex('#361f18')],
    ]);
    s.radialGlow(416 * sx, 280 * sy, 320 * sx, [
      [0, hex('#f29b42', 0.4)],
      [1, hex('#11131e', 0)],
    ]);
    s.fillRect(0, 0, 88 * sx, H, hex('#131219'));
    s.fillRect(712 * sx, 0, 88 * sx, H, hex('#131219'));

    // Pendulum arc
    s.quadCurve([165 * sx, 280 * sy], [400 * sx, 375 * sy], [635 * sx, 280 * sy], 1.8, hex('#f2b84b', 0.28), 4);

    // Swinging bronze pendulum clearly left-of-center above the bridge
    const ang = -24 * (Math.PI / 180);
    const px = 400;
    const py = -40;
    const len = 330;
    const bobX = (px + Math.sin(ang) * len) * sx;
    const bobY = (py + Math.cos(ang) * len) * sy;
    s.line(px * sx, py * sy, bobX, bobY, 5, hex('#d89e4c'));
    s.fillCircle(bobX, bobY, 56 * sx, hex('#2c201e'));
    s.strokeCircle(bobX, bobY, 56 * sx, 3.4, hex('#f2b84b'));
    s.fillCircle(bobX, bobY, 28 * sx, hex('#e85a32', 0.86));
    s.fillCircle(bobX, bobY, 10 * sx, hex('#fff1d0'));

    // Curved bridge
    s.quadCurve([72 * sx, 382 * sy], [400 * sx, 412 * sy], [728 * sx, 382 * sy], 4.0, hex('#d69d52'));
    s.quadCurve([72 * sx, 396 * sy], [400 * sx, 426 * sy], [728 * sx, 396 * sy], 1.8, hex('#855b38'));

    // Three echo silhouettes crossing bridge
    s.character(225 * sx, 390 * sy, 0.92, '#f2b84b', 0.34);
    s.character(365 * sx, 398 * sy, 0.95, '#f05a32', 0.64);
    s.character(528 * sx, 392 * sy, 1.0, '#fff4d8', 1.0);
    return s.toPng();
  }

  // Variant 3: Kule zirvesi kubbesi (12:00)
  s.linearGradient(0, 0, 0, H, [
    [0, hex('#1b1622')],
    [1, hex('#121018')],
  ]);
  s.radialGlow(400 * sx, 200 * sy, 420 * sx, [
    [0, hex('#ffe7b0', 0.82)],
    [0.36, hex('#e87938', 0.36)],
    [1, hex('#15141e', 0)],
  ]);
  s.fillPoly([[400 * sx, 210 * sy], [120 * sx, H], [290 * sx, H]], hex('#ffe7b0', 0.14));
  s.fillPoly([[400 * sx, 210 * sy], [510 * sx, H], [680 * sx, H]], hex('#ffe7b0', 0.14));

  s.gear(400 * sx, 210 * sy, 172 * sx, 152 * sx, 22, 0, null, hex('#f2c063', 0.68), 0);
  s.gear(400 * sx, 210 * sy, 102 * sx, 88 * sx, 14, 0.12, hex('#1b171f', 0.56), hex('#fff0cb'), 0);
  s.strokeCircle(400 * sx, 210 * sy, 228 * sx, 1.8, hex('#f2b84b', 0.25), 26);

  // 12:00 aligned clock hand
  s.line(400 * sx, 210 * sy, 400 * sx, 76 * sy, 4.2, hex('#fff6de'));
  s.fillCircle(400 * sx, 210 * sy, 11, hex('#fff6de'));

  // Summit stone pedestal & victorious silhouette
  s.fillPoly([[240 * sx, 445 * sy], [560 * sx, 445 * sy], [630 * sx, H], [170 * sx, H]], hex('#17141a'));
  s.fillRect(330 * sx, 428 * sy, 140 * sx, 17 * sy, hex('#2c2224'));
  s.strokeRect(330 * sx, 428 * sy, 140 * sx, 17 * sy, 1.6, hex('#f2b84b', 0.68));
  s.character(400 * sx, 428 * sy, 1.15, '#fff7e2', 1.0);
  return s.toPng();
}
