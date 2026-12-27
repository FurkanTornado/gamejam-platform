import { Surface, hex } from './demo-yanki-saati-art.mjs';

const W = 640;
const H = 400;
const sx = W / 800;
const sy = H / 500;

function p(x, y) {
  return [x * sx, y * sy];
}

function pts(list) {
  return list.map(([x, y]) => [x * sx, y * sy]);
}

function rotPt(cx, cy, x, y, rad) {
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

function rotPts(cx, cy, list, deg) {
  const rad = (deg * Math.PI) / 180;
  return list.map(([x, y]) => {
    const [rx, ry] = rotPt(cx, cy, x, y, rad);
    return [rx * sx, ry * sy];
  });
}

function polyline(s, list, width, color, dashLen = 0, gapLen = 0) {
  for (let i = 0; i < list.length - 1; i += 1) {
    const a = list[i];
    const b = list[i + 1];
    s.line(a[0], a[1], b[0], b[1], width, color, dashLen, gapLen);
  }
}

function strokeEllipse(s, cx, cy, rx, ry, width, color, steps = 64) {
  const ring = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([(cx + Math.cos(a) * rx) * sx, (cy + Math.sin(a) * ry) * sy]);
  }
  polyline(s, ring, width, color);
}

function fillWaveBand(s, yFn, bottomY, color, step = 10) {
  const poly = [];
  for (let x = 0; x <= 800; x += step) {
    poly.push([x * sx, yFn(x) * sy]);
  }
  poly.push([800 * sx, bottomY * sy]);
  poly.push([0, bottomY * sy]);
  s.fillPoly(poly, color);
}

function strokeWave(s, yFn, width, color, step = 10) {
  const list = [];
  for (let x = 0; x <= 800; x += step) {
    list.push([x * sx, yFn(x) * sy]);
  }
  polyline(s, list, width, color);
}

function starPoly(cx, cy, rOuter, rInner, points = 5, rotDeg = -90) {
  const res = [];
  const step = Math.PI / points;
  const start = (rotDeg * Math.PI) / 180;
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = start + i * step;
    res.push([(cx + Math.cos(a) * r) * sx, (cy + Math.sin(a) * r) * sy]);
  }
  return res;
}

function drawSailboat(s, cx, cy, rotDeg, scale = 1) {
  const hull = [
    [cx - 30 * scale, cy + 12 * scale],
    [cx + 30 * scale, cy + 12 * scale],
    [cx + 19 * scale, cy + 27 * scale],
    [cx - 19 * scale, cy + 27 * scale],
  ];
  const sail = [
    [cx, cy - 26 * scale],
    [cx + 23 * scale, cy + 12 * scale],
    [cx - 23 * scale, cy + 12 * scale],
  ];
  const shade = [
    [cx, cy - 26 * scale],
    [cx, cy + 12 * scale],
    [cx + 23 * scale, cy + 12 * scale],
  ];
  const shadowHull = hull.map(([x, y]) => [x + 6, y + 8]);
  s.fillPoly(rotPts(cx, cy, shadowHull, rotDeg), hex('#1e3859', 0.14));
  const rh = rotPts(cx, cy, hull, rotDeg);
  const rs = rotPts(cx, cy, sail, rotDeg);
  const rsh = rotPts(cx, cy, shade, rotDeg);
  s.fillPoly(rh, hex('#ffffff'));
  s.strokePoly(rh, 1.8, hex('#1e3859'), true);
  s.fillPoly(rs, hex('#fbf7ef'));
  s.fillPoly(rsh, hex('#d7e0ed'));
  s.strokePoly(rs, 1.8, hex('#1e3859'), true);
}

function drawCompassRose(s, cx, cy, r, rotDeg) {
  s.strokeCircle(cx * sx, cy * sy, r * sx, 1.5, hex('#1e3859', 0.48));
  s.strokeCircle(cx * sx, cy * sy, r * 0.78 * sx, 1.0, hex('#1e3859', 0.25));
  const n = [[cx, cy - r * 0.85], [cx + r * 0.18, cy], [cx, cy + r * 0.85], [cx - r * 0.18, cy]];
  const e = [[cx - r * 0.85, cy], [cx, cy - r * 0.18], [cx + r * 0.85, cy], [cx, cy + r * 0.18]];
  s.fillPoly(rotPts(cx, cy, n, rotDeg), hex('#c94f32', 0.78));
  s.fillPoly(rotPts(cx, cy, e, rotDeg), hex('#2c4f7c', 0.56));
  s.fillCircle(cx * sx, cy * sy, 3.2, hex('#f5ede0'));
}

function drawEnvelope(s, cx, cy, w, h, rotDeg) {
  const hw = w / 2;
  const hh = h / 2;
  const box = [
    [cx - hw, cy - hh],
    [cx + hw, cy - hh],
    [cx + hw, cy + hh],
    [cx - hw, cy + hh],
  ];
  const shadow = box.map(([x, y]) => [x + 5, y + 7]);
  s.fillPoly(rotPts(cx, cy, shadow, rotDeg), hex('#070a14', 0.42));
  const rb = rotPts(cx, cy, box, rotDeg);
  s.fillPoly(rb, hex('#f7f1e3'));
  s.strokePoly(rb, 2.4, hex('#e5989b'), true);
  const flap = rotPts(cx, cy, [
    [cx - hw + 4, cy - hh + 5],
    [cx, cy + 5],
    [cx + hw - 4, cy - hh + 5],
  ], rotDeg);
  polyline(s, flap, 2.4, hex('#c75b6b'));
  const seal = rotPt(cx, cy, cx, cy + 5, (rotDeg * Math.PI) / 180);
  s.fillCircle(seal[0] * sx, seal[1] * sy, 6.2, hex('#c75b6b'));
}

function drawRailcar(s, cx, cy, rotDeg, scale = 1) {
  const body = [
    [cx - 42 * scale, cy - 12 * scale],
    [cx + 42 * scale, cy - 12 * scale],
    [cx + 42 * scale, cy + 16 * scale],
    [cx - 42 * scale, cy + 16 * scale],
  ];
  const cab = [
    [cx - 30 * scale, cy - 26 * scale],
    [cx - 6 * scale, cy - 26 * scale],
    [cx - 6 * scale, cy - 12 * scale],
    [cx - 30 * scale, cy - 12 * scale],
  ];
  const chimney = [
    [cx + 16 * scale, cy - 24 * scale],
    [cx + 28 * scale, cy - 24 * scale],
    [cx + 26 * scale, cy - 12 * scale],
    [cx + 18 * scale, cy - 12 * scale],
  ];
  s.fillPoly(rotPts(cx, cy, body, rotDeg), hex('#f3f4f7'));
  s.strokePoly(rotPts(cx, cy, body, rotDeg), 1.4, hex('#2b3340'), true);
  s.fillPoly(rotPts(cx, cy, cab, rotDeg), hex('#e07a3d'));
  s.fillPoly(rotPts(cx, cy, chimney, rotDeg), hex('#3b424f'));
  for (const wx of [-24, 22]) {
    const [rx, ry] = rotPt(cx, cy, cx + wx * scale, cy + 20 * scale, (rotDeg * Math.PI) / 180);
    s.fillCircle(rx * sx, ry * sy, 7 * scale, hex('#181c24'));
    s.strokeCircle(rx * sx, ry * sy, 7 * scale, 1.8, hex('#f4b97f'));
  }
}

/* ==========================================================================
   1. SESSİZ FENER (lighthouse)
   ========================================================================== */
function lighthouseCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, 0, H, [
    [0, hex('#0a1822')],
    [0.6, hex('#132e3d')],
    [1, hex('#0b1f29')],
  ]);
  // Soft fog bands
  s.fillEllipse(480 * sx, 285 * sy, 440 * sx, 70 * sy, hex('#6ab5bf', 0.11));
  s.fillEllipse(260 * sx, 330 * sy, 380 * sx, 52 * sy, hex('#a2dce0', 0.1));

  // Sweeping light beam
  s.fillPoly(rotPts(185, 162, [[185, 152], [820, 45], [820, 285], [185, 172]], -4), hex('#ffefc2', 0.24));
  s.fillPoly(rotPts(185, 162, [[185, 156], [560, 100], [560, 232], [185, 168]], -4), hex('#ffe9ad', 0.24));
  s.radialGlow(185 * sx, 157 * sy, 85 * sx, [
    [0, hex('#fff3c4', 0.7)],
    [0.5, hex('#87d8d0', 0.18)],
    [1, hex('#132e3d', 0)],
  ]);

  // Rocky headland
  s.fillPoly(pts([[0, 368], [75, 326], [160, 336], [248, 355], [295, 392], [0, 412]]), hex('#09131a'));

  // Lighthouse tower
  s.fillPoly(pts([[158, 345], [170, 168], [200, 168], [212, 345]]), hex('#d9e4e8'));
  s.fillPoly(pts([[164, 265], [206, 265], [209, 296], [161, 296]]), hex('#c94a38'));
  s.fillPoly(pts([[168, 204], [202, 204], [204, 230], [166, 230]]), hex('#c94a38'));
  s.fillRect(166 * sx, 145 * sy, 38 * sx, 24 * sy, hex('#fff3c4'));
  s.fillPoly(pts([[160, 145], [185, 122], [210, 145]]), hex('#0d1e28'));

  // Sea and waves
  fillWaveBand(s, (x) => 392 - Math.sin((x / 120) * Math.PI) * 8, 500, hex('#07151d'));
  strokeWave(s, (x) => 425 - Math.sin((x / 160) * Math.PI) * 7, 1.8, hex('#5db7be', 0.35));
  strokeWave(s, (x) => 458 + Math.cos((x / 140) * Math.PI) * 6, 1.4, hex('#5db7be', 0.22));

  // Glowing buoys
  s.radialGlow(510 * sx, 390 * sy, 36 * sx, [
    [0, hex('#ffd166', 0.4)],
    [1, hex('#ffd166', 0)],
  ]);
  s.fillCircle(510 * sx, 390 * sy, 7, hex('#ffd166'));
  s.strokeCircle(510 * sx, 390 * sy, 20, 1.4, hex('#ffd166', 0.4));
  s.fillCircle(670 * sx, 378 * sy, 5.5, hex('#87d8d0'));
  s.strokeCircle(670 * sx, 378 * sy, 14, 1.2, hex('#87d8d0', 0.35));
  return s.toPng();
}

function lighthouseShot(variant) {
  const s = new Surface(W, H);
  if (variant === 1) {
    // Kuzey iskelesi & yakın şamandıra
    s.linearGradient(0, 0, 0, H, [
      [0, hex('#0a1822')],
      [0.62, hex('#173847')],
      [1, hex('#091a22')],
    ]);
    s.fillEllipse(420 * sx, 220 * sy, 460 * sx, 90 * sy, hex('#7fc5cc', 0.14));
    // Distant lighthouse & beam
    s.fillPoly(pts([[105, 275], [112, 188], [126, 188], [133, 275]]), hex('#89adb6', 0.48));
    s.fillPoly(pts([[119, 190], [800, 112], [800, 255], [119, 202]]), hex('#ffeeb8', 0.24));
    s.fillRect(0, 340 * sy, W, 160 * sy, hex('#07161e', 0.65));
    // Wooden pier
    s.fillPoly(pts([[0, 335], [290, 320], [315, 342], [0, 368]]), hex('#0d1b23'));
    s.fillRect(46 * sx, 340 * sy, 18 * sx, 160 * sy, hex('#081218'));
    s.fillRect(148 * sx, 330 * sy, 18 * sx, 170 * sy, hex('#081218'));
    s.fillRect(250 * sx, 322 * sy, 16 * sx, 178 * sy, hex('#081218'));
    // Close buoy
    s.radialGlow(545 * sx, 288 * sy, 68 * sx, [
      [0, hex('#ffd166', 0.45)],
      [1, hex('#ffd166', 0)],
    ]);
    s.fillPoly(pts([[521, 354], [569, 354], [559, 298], [531, 298]]), hex('#c94a38'));
    s.fillPoly(pts([[527, 326], [563, 326], [561, 336], [529, 336]]), hex('#f3e8d0', 0.75));
    s.fillCircle(545 * sx, 288 * sy, 8.5, hex('#fff0b5'));
    strokeEllipse(s, 545, 360, 70, 11, 1.8, hex('#7fc5cc', 0.46));
    strokeEllipse(s, 545, 362, 108, 16, 1.2, hex('#7fc5cc', 0.24));
    return s.toPng();
  }
  if (variant === 2) {
    // Gece fırtınasında dar huzme
    s.linearGradient(0, 0, 0, H, [
      [0, hex('#061017')],
      [0.65, hex('#0c2230')],
      [1, hex('#07151f')],
    ]);
    // Storm rain streaks
    for (let i = 0; i < 28; i += 1) {
      const rx = ((i * 73 + 19) % 780) * sx;
      const ry = ((i * 47 + 11) % 310) * sy;
      s.line(rx, ry, rx - 14, ry + 36, 1.1, hex('#87d8d0', 0.16));
    }
    s.fillPoly(pts([[620, 120], [0, 208], [0, 338], [620, 148]]), hex('#ffeeb8', 0.26));
    s.fillPoly(pts([[475, 355], [560, 315], [645, 315], [800, 330], [800, 500], [420, 500]]), hex('#09151d'));
    s.fillPoly(pts([[590, 345], [604, 132], [638, 132], [652, 345]]), hex('#d3e0e5'));
    s.fillPoly(pts([[598, 224], [644, 224], [647, 256], [595, 256]]), hex('#c94a38'));
    s.fillRect(602 * sx, 114 * sy, 38 * sx, 22 * sy, hex('#fff4c8'));
    fillWaveBand(s, (x) => 365 - Math.sin((x / 130) * Math.PI) * 14, 500, hex('#0a202c'));
    s.quadCurve(p(90, 392), p(250, 345), p(385, 375), 2.2, hex('#ffd166'), 4);
    s.quadCurve(p(385, 375), p(480, 392), p(560, 340), 2.2, hex('#ffd166'), 4);
    s.fillCircle(155 * sx, 382 * sy, 7, hex('#ffd166'));
    s.fillCircle(320 * sx, 364 * sy, 6, hex('#87d8d0'));
    s.fillCircle(465 * sx, 356 * sy, 5.5, hex('#ffd166'));
    return s.toPng();
  }
  // Variant 3: Şafak öncesi liman girişi ve üçüz şamandıra hattı
  s.linearGradient(0, 0, 0, H, [
    [0, hex('#0b1e29')],
    [0.52, hex('#1d4454')],
    [1, hex('#081720')],
  ]);
  s.radialGlow(400 * sx, 255 * sy, 260 * sx, [
    [0, hex('#ffd89a', 0.3)],
    [1, hex('#1d4454', 0)],
  ]);
  s.fillPoly(pts([[0, 310], [180, 270], [270, 312], [0, 330]]), hex('#0a1821'));
  s.fillPoly(pts([[800, 305], [610, 265], [530, 312], [800, 332]]), hex('#0a1821'));
  s.fillPoly(pts([[610, 265], [618, 175], [634, 175], [642, 265]]), hex('#d3e0e5'));
  s.fillPoly(pts([[626, 180], [180, 250], [180, 310], [626, 192]]), hex('#ffefc2', 0.22));
  fillWaveBand(s, (x) => 320 + Math.sin((x / 100) * Math.PI) * 5, 500, hex('#091c26'));
  for (const [bx, by, r, c] of [[240, 378, 7, '#ffd166'], [380, 352, 6, '#87d8d0'], [505, 332, 5.5, '#ffd166']]) {
    s.radialGlow(bx * sx, by * sy, 32 * sx, [[0, hex(c, 0.35)], [1, hex(c, 0)]]);
    s.fillCircle(bx * sx, by * sy, r, hex(c));
    strokeEllipse(s, bx, by + 6, r * 5.2, r * 1.1, 1.3, hex(c, 0.35));
  }
  return s.toPng();
}

/* ==========================================================================
   2. KÂĞIT ROTA (origami)
   ========================================================================== */
function origamiCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, W, H, [
    [0, hex('#f2eadc')],
    [1, hex('#dfd2bc')],
  ]);
  // Crease fold lines
  s.line(0, 160 * sy, 800 * sx, 330 * sy, 1.4, hex('#294366', 0.24), 8, 6);
  s.line(280 * sx, 0, 490 * sx, 500 * sy, 1.4, hex('#294366', 0.24), 8, 6);
  s.line(600 * sx, 0, 180 * sx, 500 * sy, 1.4, hex('#294366', 0.24), 8, 6);

  // Contour ellipses
  strokeEllipse(s, 220, 240, 145, 95, 1.3, hex('#294366', 0.2));
  strokeEllipse(s, 220, 240, 100, 62, 1.3, hex('#294366', 0.16));
  strokeEllipse(s, 600, 270, 135, 88, 1.3, hex('#294366', 0.2));

  // Folded indigo & coral islands
  s.fillPoly(pts([[140, 260], [225, 180], [305, 245], [210, 295]]), hex('#2c4f7c'));
  s.fillPoly(pts([[225, 180], [305, 245], [210, 295]]), hex('#1e3859'));
  s.fillPoly(pts([[525, 290], [610, 205], [695, 270], [595, 320]]), hex('#c94f32'));
  s.fillPoly(pts([[610, 205], [695, 270], [595, 320]]), hex('#9c3821'));

  // Dashed route and paper boat
  s.quadCurve(p(270, 255), p(420, 145), p(555, 235), 2.8, hex('#c94f32'), 4);
  drawSailboat(s, 395, 186, -14, 1.15);
  return s.toPng();
}

function origamiShot(variant) {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#e9dec9'));
  s.fillPoly(pts([[0, 0], [440, 0], [290, 500], [0, 500]]), hex('#f5ede0'));
  s.line(440 * sx, 0, 290 * sx, 500 * sy, 1.8, hex('#1e3859', 0.3), 10, 7);

  if (variant === 1) {
    drawCompassRose(s, 150, 125, 54, 12);
    s.fillPoly(pts([[430, 175], [565, 115], [680, 210], [530, 260]]), hex('#2c4f7c'));
    s.fillPoly(pts([[565, 115], [680, 210], [530, 260]]), hex('#1b3557'));
    s.quadCurve(p(120, 380), p(320, 260), p(540, 210), 3.0, hex('#c94f32'), 4);
    drawSailboat(s, 368, 275, -18, 1.25);
    return s.toPng();
  }
  if (variant === 2) {
    drawCompassRose(s, 650, 120, 48, 28);
    s.fillPoly(pts([[90, 215], [220, 155], [315, 235], [170, 290]]), hex('#c94f32'));
    s.fillPoly(pts([[220, 155], [315, 235], [170, 290]]), hex('#9c3821'));
    s.fillPoly(pts([[480, 310], [600, 235], [705, 310], [570, 370]]), hex('#2c4f7c'));
    s.fillPoly(pts([[600, 235], [705, 310], [570, 370]]), hex('#1b3557'));
    s.quadCurve(p(190, 390), p(390, 230), p(590, 295), 2.8, hex('#c94f32'), 4);
    s.quadCurve(p(160, 130), p(380, 195), p(595, 150), 1.6, hex('#294366', 0.35), 4);
    drawSailboat(s, 420, 260, -10, 1.15);
    return s.toPng();
  }
  // Variant 3: Üç ada parkuru
  drawCompassRose(s, 130, 385, 44, -18);
  strokeEllipse(s, 620, 175, 115, 72, 1.3, hex('#294366', 0.22));
  s.fillPoly(pts([[115, 210], [210, 130], [285, 195], [185, 250]]), hex('#2c4f7c'));
  s.fillPoly(pts([[210, 130], [285, 195], [185, 250]]), hex('#1e3859'));
  s.fillPoly(pts([[355, 330], [450, 265], [525, 325], [420, 375]]), hex('#c98d48'));
  s.fillPoly(pts([[450, 265], [525, 325], [420, 375]]), hex('#a66f2f'));
  s.fillPoly(pts([[545, 200], [645, 125], [725, 195], [615, 245]]), hex('#c94f32'));
  s.fillPoly(pts([[645, 125], [725, 195], [615, 245]]), hex('#9c3821'));
  s.quadCurve(p(245, 195), p(330, 275), p(415, 300), 2.6, hex('#c94f32'), 4);
  s.quadCurve(p(450, 290), p(525, 210), p(590, 190), 2.6, hex('#c94f32'), 4);
  drawSailboat(s, 520, 222, -26, 1.08);
  s.strokeCircle(620 * sx, 165 * sy, 18, 2.0, hex('#ffd166'));
  return s.toPng();
}

/* ==========================================================================
   3. TOZ SENFONİSİ (rhythm)
   ========================================================================== */
function rhythmCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, W, H, [
    [0, hex('#171026')],
    [0.6, hex('#28163a')],
    [1, hex('#3c1b36')],
  ]);
  s.fillPoly(pts([[520, 0], [800, 0], [590, 500], [220, 500]]), hex('#ffcf7d', 0.1));
  s.radialGlow(400 * sx, 250 * sy, 210 * sx, [
    [0, hex('#ffd166', 0.2)],
    [0.6, hex('#c084fc', 0.08)],
    [1, hex('#171026', 0)],
  ]);
  s.strokeCircle(400 * sx, 250 * sy, 65 * sx, 2.4, hex('#ff7a6b'));
  s.strokeCircle(400 * sx, 250 * sy, 122 * sx, 2.4, hex('#ffd166'), 22);
  s.strokeCircle(400 * sx, 250 * sy, 185 * sx, 2.2, hex('#c084fc', 0.68));
  s.strokeCircle(400 * sx, 250 * sy, 245 * sx, 1.8, hex('#ff7a6b', 0.3));
  s.fillCircle(512 * sx, 296 * sy, 10, hex('#ffd166'));
  s.fillCircle(272 * sx, 118 * sy, 8.5, hex('#ff7a6b'));
  s.fillCircle(400 * sx, 250 * sy, 18, hex('#fff1d6'));
  for (const [dx, dy, r] of [[140, 110, 3], [230, 390, 4], [640, 140, 3.5], [690, 340, 2.5], [560, 80, 2.2], [175, 255, 2.6]]) {
    s.fillCircle(dx * sx, dy * sy, r, hex('#fff1d6', 0.72));
  }
  return s.toPng();
}

function rhythmShot(variant) {
  const s = new Surface(W, H);
  if (variant === 1) {
    s.linearGradient(0, 0, W, H, [[0, hex('#1a112a')], [1, hex('#29163a')]]);
    s.fillPoly(pts([[90, 0], [380, 0], [640, 500], [260, 500]]), hex('#ffd893', 0.11));
    s.strokeCircle(260 * sx, 240 * sy, 88 * sx, 2.8, hex('#ffd166'));
    s.strokeCircle(430 * sx, 285 * sy, 112 * sx, 2.8, hex('#ff7a6b'));
    s.strokeCircle(575 * sx, 205 * sy, 76 * sx, 2.8, hex('#c084fc'));
    s.radialGlow(260 * sx, 240 * sy, 40 * sx, [[0, hex('#fff2d6', 0.4)], [1, hex('#fff2d6', 0)]]);
    s.fillCircle(260 * sx, 240 * sy, 13, hex('#fff2d6'));
    s.fillCircle(430 * sx, 285 * sy, 15, hex('#ffd166'));
    s.fillCircle(575 * sx, 205 * sy, 11.5, hex('#ff7a6b'));
    return s.toPng();
  }
  if (variant === 2) {
    s.linearGradient(0, 0, W, H, [[0, hex('#211330')], [1, hex('#351838')]]);
    for (let y = 120; y <= 380; y += 65) {
      s.line(0, y * sy, W, y * sy, 1.0, hex('#c084fc', 0.16));
    }
    strokeWave(s, (x) => 250 - Math.sin((x / 200) * Math.PI) * 76, 3.6, hex('#ffd166'));
    strokeWave(s, (x) => 250 + Math.sin((x / 200) * Math.PI) * 62, 2.6, hex('#ff7a6b', 0.72));
    s.fillCircle(200 * sx, 250 * sy, 11.5, hex('#fff1d6'));
    s.fillCircle(400 * sx, 250 * sy, 18, hex('#ffd166'));
    s.fillCircle(600 * sx, 250 * sy, 11.5, hex('#ff7a6b'));
    return s.toPng();
  }
  // Variant 3: Harmoniler ve pencere ışığı
  s.linearGradient(0, 0, 0, H, [[0, hex('#181028')], [1, hex('#3a1b33')]]);
  s.fillPoly(pts([[280, 0], [520, 0], [700, 500], [100, 500]]), hex('#ffd893', 0.09));
  for (const [rx, ry, c] of [[95, 42, '#ff7a6b'], [175, 76, '#ffd166'], [265, 118, '#c084fc'], [350, 155, '#ffd166']]) {
    strokeEllipse(s, 400, 250, rx, ry, 2.0, hex(c, 0.72));
  }
  for (const [px, py, r, c] of [[240, 210, 7, '#ffd166'], [345, 290, 8, '#ff7a6b'], [465, 212, 9, '#fff1d6'], [575, 286, 7.5, '#c084fc']]) {
    s.radialGlow(px * sx, py * sy, 28 * sx, [[0, hex(c, 0.45)], [1, hex(c, 0)]]);
    s.fillCircle(px * sx, py * sy, r, hex(c));
  }
  return s.toPng();
}

/* ==========================================================================
   4. CAM LABİRENT (prism)
   ========================================================================== */
function prismCover() {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#0d141c'));
  // Blueprint grid
  for (let y = 100; y < 500; y += 100) s.line(0, y * sy, W, y * sy, 1, hex('#22384c'));
  for (let x = 160; x < 800; x += 160) s.line(x * sx, 0, x * sx, H, 1, hex('#22384c'));

  // Central prism
  const tri = pts([[390, 115], [475, 260], [305, 260]]);
  s.fillPoly(tri, hex('#18384a', 0.76));
  s.strokePoly(tri, 2.4, hex('#5be4f5'), true);

  // Mirror slabs
  s.line(175 * sx, 360 * sy, 255 * sx, 270 * sy, 5.2, hex('#e2f7ff'));
  s.line(590 * sx, 125 * sy, 670 * sx, 215 * sy, 5.2, hex('#e2f7ff'));

  // Laser beam + glow
  const beam = pts([[30, 315], [215, 315], [390, 210], [630, 170], [740, 390]]);
  polyline(s, beam, 10, hex('#5be4f5', 0.24));
  polyline(s, beam, 3.4, hex('#ffdf5d'));

  s.radialGlow(740 * sx, 390 * sy, 40 * sx, [[0, hex('#ffdf5d', 0.5)], [1, hex('#ffdf5d', 0)]]);
  s.fillCircle(740 * sx, 390 * sy, 13, hex('#ffdf5d'));
  s.strokeCircle(740 * sx, 390 * sy, 24, 1.8, hex('#ffdf5d', 0.46));
  return s.toPng();
}

function prismShot(variant) {
  const s = new Surface(W, H);
  if (variant === 1) {
    s.fillRect(0, 0, W, H, hex('#0d151d'));
    for (let x = 100; x < 800; x += 100) s.line(x * sx, 0, x * sx, H, 1, hex('#1a2c3d'));
    const p1 = pts([[240, 120], [315, 245], [165, 245]]);
    const p2 = pts([[560, 255], [635, 380], [485, 380]]);
    s.fillPoly(p1, hex('#17384a', 0.85));
    s.strokePoly(p1, 2.2, hex('#5be4f5'), true);
    s.fillPoly(p2, hex('#17384a', 0.85));
    s.strokePoly(p2, 2.2, hex('#5be4f5'), true);
    const beam = pts([[0, 190], [240, 190], [560, 320], [760, 110]]);
    polyline(s, beam, 10, hex('#5be4f5', 0.24));
    polyline(s, beam, 3.4, hex('#ffdf5d'));
    s.fillCircle(760 * sx, 110 * sy, 14, hex('#ffdf5d'));
    return s.toPng();
  }
  if (variant === 2) {
    s.fillRect(0, 0, W, H, hex('#0a1219'));
    s.line(0, 80 * sy, W, 210 * sy, 1.4, hex('#1f384d'));
    s.line(0, 420 * sy, W, 290 * sy, 1.4, hex('#1f384d'));
    const beam = pts([[40, 250], [280, 145], [500, 350], [720, 250]]);
    polyline(s, beam, 9, hex('#ff7a6b', 0.22));
    polyline(s, beam, 3.4, hex('#5be4f5'));
    s.fillPoly(pts([[720, 210], [755, 250], [720, 290], [685, 250]]), hex('#ffdf5d'));
    return s.toPng();
  }
  // Variant 3: Çift hedefe ayrılan prizma odası
  s.fillRect(0, 0, W, H, hex('#0c141d'));
  for (let i = -3; i <= 7; i += 1) {
    s.line((i * 140) * sx, 0, (i * 140 + 260) * sx, H, 1, hex('#192a3b'));
  }
  const tri = pts([[400, 315], [478, 175], [322, 175]]);
  s.fillPoly(tri, hex('#183a4f', 0.85));
  s.strokePoly(tri, 2.4, hex('#5be4f5'), true);
  polyline(s, pts([[0, 235], [360, 235]]), 8, hex('#fff6de', 0.25));
  polyline(s, pts([[0, 235], [360, 235]]), 3.2, hex('#fff6de'));
  polyline(s, pts([[435, 215], [700, 105]]), 9, hex('#5be4f5', 0.25));
  polyline(s, pts([[435, 215], [700, 105]]), 3.2, hex('#5be4f5'));
  polyline(s, pts([[435, 245], [700, 385]]), 9, hex('#ffdf5d', 0.24));
  polyline(s, pts([[435, 245], [700, 385]]), 3.2, hex('#ffdf5d'));
  s.fillCircle(700 * sx, 105 * sy, 12, hex('#5be4f5'));
  s.fillCircle(700 * sx, 385 * sy, 12, hex('#ffdf5d'));
  return s.toPng();
}

/* ==========================================================================
   5. KÖPRÜ USTASI (bridge)
   ========================================================================== */
function bridgeCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, 0, H, [
    [0, hex('#1c2c3d')],
    [0.58, hex('#3c434d')],
    [1, hex('#613627')],
  ]);
  s.radialGlow(620 * sx, 120 * sy, 90 * sx, [
    [0, hex('#f4b97f', 0.45)],
    [1, hex('#f4b97f', 0)],
  ]);
  s.fillCircle(620 * sx, 120 * sy, 43, hex('#f4b97f', 0.36));
  s.fillPoly(pts([[0, 275], [180, 275], [235, 500], [0, 500]]), hex('#231919'));
  s.fillPoly(pts([[620, 275], [800, 275], [800, 500], [560, 500]]), hex('#231919'));
  s.line(160 * sx, 280 * sy, 640 * sx, 280 * sy, 4.0, hex('#e07a3d'));
  s.line(200 * sx, 340 * sy, 600 * sx, 340 * sy, 4.0, hex('#e07a3d'));
  polyline(s, pts([[175, 280], [230, 340], [285, 280], [340, 340], [395, 280], [450, 340], [505, 280], [560, 340], [615, 280]]), 3.2, hex('#e07a3d'));
  drawRailcar(s, 316, 256, 0, 0.96);
  // Subtle steam puffs
  s.fillCircle(364 * sx, 218 * sy, 9, hex('#f3f4f7', 0.34));
  s.fillCircle(382 * sx, 206 * sy, 12, hex('#f3f4f7', 0.2));
  return s.toPng();
}

function bridgeShot(variant) {
  const s = new Surface(W, H);
  if (variant === 1) {
    s.linearGradient(0, 0, 0, H, [[0, hex('#1f2c3c')], [1, hex('#2e3844')]]);
    s.fillPoly(pts([[0, 330], [220, 330], [270, 500], [0, 500]]), hex('#251a19'));
    s.fillPoly(pts([[560, 235], [800, 235], [800, 500], [510, 500]]), hex('#251a19'));
    s.line(180 * sx, 330 * sy, 600 * sx, 238 * sy, 4.2, hex('#e07a3d'));
    s.line(210 * sx, 382 * sy, 580 * sx, 294 * sy, 4.2, hex('#e07a3d'));
    polyline(s, pts([[210, 324], [270, 368], [330, 298], [395, 338], [465, 268], [530, 305], [585, 242]]), 3.4, hex('#e07a3d'));
    drawRailcar(s, 395, 268, -12, 1.0);
    return s.toPng();
  }
  if (variant === 2) {
    s.linearGradient(0, 0, 0, H, [[0, hex('#252f40')], [0.6, hex('#5a3d38')], [1, hex('#33201b')]]);
    s.fillPoly(pts([[0, 220], [160, 220], [210, 500], [0, 500]]), hex('#201515'));
    s.fillPoly(pts([[640, 220], [800, 220], [800, 500], [590, 500]]), hex('#201515'));
    // Twin-deck truss bridge
    s.line(150 * sx, 226 * sy, 650 * sx, 226 * sy, 3.8, hex('#e07a3d'));
    s.line(170 * sx, 320 * sy, 630 * sx, 320 * sy, 3.8, hex('#e07a3d'));
    s.line(185 * sx, 376 * sy, 615 * sx, 376 * sy, 3.0, hex('#b95c2b'));
    polyline(s, pts([[170, 226], [240, 320], [310, 226], [380, 320], [450, 226], [520, 320], [590, 226]]), 2.8, hex('#e07a3d'));
    drawRailcar(s, 465, 200, 0, 0.94);
    s.line(350 * sx, 198 * sy, 412 * sx, 198 * sy, 1.8, hex('#f4b97f', 0.48));
    s.line(368 * sx, 208 * sy, 412 * sx, 208 * sy, 1.4, hex('#f4b97f', 0.34));
    return s.toPng();
  }
  // Variant 3: Asma kanyon köprüsü ve tünel ışığı
  s.linearGradient(0, 0, 0, H, [[0, hex('#1a2a3e')], [0.65, hex('#46424a')], [1, hex('#6c3e2c')]]);
  s.fillPoly(pts([[0, 285], [140, 285], [175, 500], [0, 500]]), hex('#1f1616'));
  s.fillPoly(pts([[650, 285], [800, 285], [800, 500], [615, 500]]), hex('#1f1616'));
  s.line(130 * sx, 290 * sy, 670 * sx, 290 * sy, 4.2, hex('#e07a3d'));
  s.quadCurve(p(130, 145), p(400, 285), p(670, 145), 2.8, hex('#f4b97f', 0.72));
  s.fillRect(126 * sx, 128 * sy, 14 * sx, 162 * sy, hex('#e07a3d'));
  s.fillRect(660 * sx, 128 * sy, 14 * sx, 162 * sy, hex('#e07a3d'));
  for (let x = 190; x <= 610; x += 60) {
    const t = (x - 130) / 540;
    const cy = (1 - t) * (1 - t) * 145 + 2 * (1 - t) * t * 285 + t * t * 145;
    s.line(x * sx, cy * sy, x * sx, 290 * sy, 1.4, hex('#f4b97f', 0.5));
  }
  s.radialGlow(668 * sx, 260 * sy, 32 * sx, [[0, hex('#ffd166', 0.5)], [1, hex('#ffd166', 0)]]);
  s.fillCircle(668 * sx, 260 * sy, 5.5, hex('#ffd166'));
  drawRailcar(s, 520, 266, 0, 0.92);
  return s.toPng();
}

/* ==========================================================================
   6. GECE POSTASI (nightmail)
   ========================================================================== */
function nightmailCover() {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#141a2e'));
  s.radialGlow(544 * sx, 170 * sy, 230 * sx, [
    [0, hex('#ffe29a', 0.56)],
    [1, hex('#141a2e', 0)],
  ]);
  // Rooftops
  s.fillPoly(pts([[0, 330], [140, 240], [290, 330], [290, 500], [0, 500]]), hex('#0d1120'));
  s.fillPoly(pts([[240, 360], [420, 255], [590, 360], [590, 500], [240, 500]]), hex('#101528'));
  s.fillPoly(pts([[520, 340], [680, 235], [800, 320], [800, 500], [520, 500]]), hex('#0c101d'));
  // Warm attic windows
  s.fillRect(120 * sx, 335 * sy, 38 * sx, 54 * sy, hex('#ffd479'));
  s.fillRect(398 * sx, 350 * sy, 44 * sx, 58 * sy, hex('#ffd479', 0.9));
  s.fillRect(655 * sx, 328 * sy, 34 * sx, 48 * sy, hex('#e5989b'));
  // Floating letter envelope
  drawEnvelope(s, 334, 186, 128, 82, -6);
  // Rain streaks
  for (const [x1, y1] of [[90, 40], [210, 60], [480, 35], [720, 70], [140, 140], [610, 110], [45, 200], [740, 190]]) {
    s.line(x1 * sx, y1 * sy, (x1 - 18) * sx, (y1 + 65) * sy, 1.3, hex('#9ab0d9', 0.3));
  }
  return s.toPng();
}

function nightmailShot(variant) {
  const s = new Surface(W, H);
  if (variant === 1) {
    s.fillRect(0, 0, W, H, hex('#13192c'));
    s.fillRect(260 * sx, 95 * sy, 280 * sx, 310 * sy, hex('#24223a'));
    s.strokeRect(260 * sx, 95 * sy, 280 * sx, 310 * sy, 3.6, hex('#ffd479'));
    s.fillRect(282 * sx, 118 * sy, 236 * sx, 264 * sy, hex('#ffd479', 0.88));
    s.line(400 * sx, 118 * sy, 400 * sx, 382 * sy, 6.5, hex('#24223a'));
    s.line(282 * sx, 250 * sy, 518 * sx, 250 * sy, 6.5, hex('#24223a'));
    drawEnvelope(s, 542, 330, 124, 78, 8);
    return s.toPng();
  }
  if (variant === 2) {
    s.linearGradient(0, 0, 0, H, [[0, hex('#0f1628')], [1, hex('#1b223d')]]);
    // Crescent moon
    s.fillCircle(650 * sx, 96 * sy, 26, hex('#ffe9b8'));
    s.fillCircle(662 * sx, 88 * sy, 24, hex('#11182b'));
    // Five rooftops
    for (const [x0, xp, x1, yp, wy, wc] of [
      [-10, 85, 175, 290, 355, '#ffd479'],
      [140, 235, 330, 260, 335, '#e5989b'],
      [295, 395, 500, 285, 350, '#ffd479'],
      [460, 560, 665, 245, 325, '#3b4363'],
      [625, 725, 820, 275, 345, '#ffd479'],
    ]) {
      s.fillPoly(pts([[x0, 360], [xp, yp], [x1, 360], [x1, 500], [x0, 500]]), hex('#0c101d'));
      s.fillRect((xp - 16) * sx, wy * sy, 32 * sx, 44 * sy, hex(wc));
    }
    s.quadCurve(p(85, 355), p(240, 175), p(395, 350), 2.2, hex('#ffe29a', 0.72), 4);
    s.quadCurve(p(395, 350), p(560, 200), p(725, 345), 2.2, hex('#ffe29a', 0.72), 4);
    return s.toPng();
  }
  // Variant 3: Sokak lambası ve zarf destesi
  s.fillRect(0, 0, W, H, hex('#101628'));
  s.radialGlow(250 * sx, 165 * sy, 210 * sx, [[0, hex('#ffe29a', 0.62)], [1, hex('#101628', 0)]]);
  s.fillRect(244 * sx, 185 * sy, 12 * sx, 315 * sy, hex('#0a0d17'));
  s.fillPoly(pts([[225, 185], [275, 185], [265, 145], [235, 145]]), hex('#ffd479'));
  s.fillRect(0, 415 * sy, W, 85 * sy, hex('#090c16'));
  drawEnvelope(s, 515, 340, 118, 72, -10);
  drawEnvelope(s, 545, 358, 118, 72, 4);
  for (let i = 0; i < 20; i += 1) {
    const rx = ((i * 59 + 17) % 780) * sx;
    const ry = ((i * 41 + 9) % 360) * sy;
    s.line(rx, ry, rx - 14, ry + 48, 1.2, hex('#9ab0d9', 0.25));
  }
  return s.toPng();
}

/* ==========================================================================
   7. DERİN SİNYAL (sonar)
   ========================================================================== */
function sonarCover() {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#071618'));
  for (const r of [60, 125, 190, 255]) {
    s.strokeCircle(400 * sx, 250 * sy, r * sx, 1.4, hex('#18c4b0', 0.28));
  }
  s.line(400 * sx, 0, 400 * sx, H, 1.2, hex('#18c4b0', 0.24));
  s.line(0, 250 * sy, W, 250 * sy, 1.2, hex('#18c4b0', 0.24));
  // Radar sweep wedge
  const wedge = [[400 * sx, 250 * sy]];
  for (let i = 0; i <= 20; i += 1) {
    const a = (-34 + (i / 20) * 34) * (Math.PI / 180);
    wedge.push([(400 + Math.cos(a) * 230) * sx, (250 + Math.sin(a) * 230) * sy]);
  }
  s.fillPoly(wedge, hex('#18c4b0', 0.24));
  s.line(400 * sx, 250 * sy, 595 * sx, 120 * sy, 2.6, hex('#35dbc7'));
  // Blips
  s.radialGlow(535 * sx, 182 * sy, 32 * sx, [[0, hex('#35dbc7', 0.5)], [1, hex('#35dbc7', 0)]]);
  s.fillCircle(535 * sx, 182 * sy, 6, hex('#35dbc7'));
  s.strokeCircle(535 * sx, 182 * sy, 16, 1.8, hex('#35dbc7', 0.58));
  s.fillCircle(295 * sx, 322 * sy, 4.5, hex('#7aa2ff'));
  return s.toPng();
}

function sonarShot(variant) {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#061417'));
  if (variant === 1 || variant === 2) {
    const tx = 340 + variant * 70;
    const shift = variant * 12;
    strokeWave(s, (x) => 340 - Math.sin((x / 200) * Math.PI) * 35 + shift, 1.4, hex('#18c4b0', 0.28));
    strokeWave(s, (x) => 385 - Math.sin((x / 200) * Math.PI) * 35 + shift, 1.4, hex('#18c4b0', 0.24));
    strokeWave(s, (x) => 430 - Math.sin((x / 200) * Math.PI) * 35 + shift, 1.4, hex('#18c4b0', 0.2));
    s.strokeCircle(tx * sx, 240 * sy, 85 * sx, 1.8, hex('#35dbc7'), 24);
    if (variant === 2) {
      s.strokeCircle(tx * sx, 240 * sy, 128 * sx, 1.2, hex('#35dbc7', 0.35));
      for (let i = 0; i < 12; i += 1) {
        const bx = 56 + i * 16;
        const bh = 16 + ((i * 23) % 52);
        s.fillRect(bx * sx, (250 - bh / 2) * sy, 6 * sx, bh * sy, hex('#35dbc7', 0.55));
      }
    }
    s.fillCircle(tx * sx, 240 * sy, 8.5, hex('#35dbc7'));
    s.strokeRect((tx - 32) * sx, 208 * sy, 64 * sx, 64 * sy, 1.8, hex('#7aa2ff'));
    return s.toPng();
  }
  // Variant 3: Üçlü yankı kesişimi
  for (const [cx, cy, r, c] of [[290, 260, 175, '#18c4b0'], [465, 195, 165, '#35dbc7'], [465, 325, 155, '#7aa2ff']]) {
    s.strokeCircle(cx * sx, cy * sy, r * sx, 1.5, hex(c, 0.42), 26);
  }
  s.radialGlow(440 * sx, 240 * sy, 46 * sx, [[0, hex('#35dbc7', 0.55)], [1, hex('#35dbc7', 0)]]);
  s.fillCircle(440 * sx, 240 * sy, 7, hex('#e6fffb'));
  s.strokePoly(pts([[440, 212], [468, 240], [440, 268], [412, 240]]), 2.0, hex('#35dbc7'), true);
  // Left depth ruler
  for (let y = 70; y <= 430; y += 36) {
    s.line(36 * sx, y * sy, (y % 72 === 0 ? 58 : 48) * sx, y * sy, 1.4, hex('#18c4b0', 0.42));
  }
  return s.toPng();
}

/* ==========================================================================
   8. YILDIZ PATİKASI (starpath — playable HTML5 Arcade)
   ========================================================================== */
export function makeYildizPatikasiCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, 0, H, [
    [0, hex('#101d3f')],
    [0.55, hex('#1b234e')],
    [1, hex('#33204f')],
  ]);
  s.radialGlow(540 * sx, 165 * sy, 230 * sx, [
    [0, hex('#f3cc7a', 0.28)],
    [1, hex('#1b234e', 0)],
  ]);
  // Starfield
  for (let i = 0; i < 42; i += 1) {
    const x = (i * 157 + 31) % 790;
    const y = (i * 89 + 19) % 480;
    const r = (i % 3) + 1.2;
    s.fillCircle(x * sx, y * sy, r, hex('#ffffff', i % 4 === 0 ? 0.85 : 0.46));
  }
  // Curved glowing path
  s.quadCurve(p(115, 365), p(375, 315), p(565, 160), 3.0, hex('#f3cc7a', 0.52), 4);
  // Golden collectible stars
  for (const [cx, cy, r] of [[310, 322, 16], [448, 240, 20], [568, 152, 28]]) {
    s.radialGlow(cx * sx, cy * sy, r * 2.4 * sx, [[0, hex('#f3cc7a', 0.45)], [1, hex('#f3cc7a', 0)]]);
    s.fillPoly(starPoly(cx, cy, r, r * 0.45, 5, -90), hex('#f3cc7a'));
  }
  // Hazard orb
  s.radialGlow(380 * sx, 130 * sy, 48 * sx, [[0, hex('#f97373', 0.35)], [1, hex('#f97373', 0)]]);
  s.fillCircle(380 * sx, 130 * sy, 21, hex('#f97373'));
  // Player mint orb with star
  s.radialGlow(195 * sx, 345 * sy, 52 * sx, [[0, hex('#7de2d1', 0.38)], [1, hex('#7de2d1', 0)]]);
  s.fillCircle(195 * sx, 345 * sy, 25, hex('#7de2d1'));
  s.fillPoly(starPoly(195, 345, 13, 5.5, 5, -90), hex('#10172b'));
  return s.toPng();
}

export function makeYildizPatikasiScreenshot() {
  const s = new Surface(W, H);
  s.fillRect(0, 0, W, H, hex('#10172b'));
  s.fillRect(28 * sx, 34 * sy, 744 * sx, 432 * sy, hex('#18244a'));
  s.strokeRect(28 * sx, 34 * sy, 744 * sx, 432 * sy, 2.4, hex('#f3cc7a'));
  for (let i = 0; i < 30; i += 1) {
    const x = 44 + ((i * 251 + i * i * 37 + 21) % 710);
    const y = 50 + ((i * 173 + i * i * 19 + 17) % 396);
    s.fillCircle(x * sx, y * sy, (i % 2) + 1.4, hex('#ffffff', 0.62));
  }
  // Vertically oscillating hazard & dotted path
  s.line(420 * sx, 68 * sy, 420 * sx, 428 * sy, 1.8, hex('#f97373', 0.38), 6, 6);
  s.fillCircle(420 * sx, 155 * sy, 18, hex('#f97373'));
  // Collectible stars
  s.radialGlow(615 * sx, 225 * sy, 36 * sx, [[0, hex('#f3cc7a', 0.4)], [1, hex('#f3cc7a', 0)]]);
  s.fillPoly(starPoly(615, 225, 18, 8, 5, -90), hex('#f3cc7a'));
  s.fillPoly(starPoly(560, 355, 13, 6, 5, -90), hex('#f3cc7a'));
  // Player orb & trail
  s.quadCurve(p(110, 260), p(215, 240), p(280, 250), 2.4, hex('#7de2d1', 0.4), 4);
  s.fillCircle(280 * sx, 250 * sy, 21, hex('#7de2d1'));
  s.fillPoly(starPoly(280, 250, 11, 4.5, 5, -90), hex('#10172b'));
  return s.toPng();
}

/* ==========================================================================
   9. GECE PUSULASI (active event HTML5 game)
   ========================================================================== */
export function makeGecePusulasiCover() {
  const s = new Surface(W, H);
  s.linearGradient(0, 0, W, H, [
    [0, hex('#0c1732')],
    [0.55, hex('#182b4d')],
    [1, hex('#2a2a46')],
  ]);
  s.radialGlow(400 * sx, 250 * sy, 240 * sx, [
    [0, hex('#e5ba68', 0.24)],
    [1, hex('#182b4d', 0)],
  ]);
  // Subtle stars
  for (let i = 0; i < 36; i += 1) {
    const x = (i * 139 + 29) % 790;
    const y = (i * 97 + 13) % 490;
    s.fillCircle(x * sx, y * sy, (i % 2) + 1.1, hex('#ffffff', i % 3 === 0 ? 0.72 : 0.34));
  }
  // Ornate brass compass ring
  s.strokeCircle(400 * sx, 250 * sy, 152 * sx, 2.8, hex('#e5ba68', 0.84));
  s.strokeCircle(400 * sx, 250 * sy, 134 * sx, 1.4, hex('#e5ba68', 0.36), 36);
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const r0 = i % 3 === 0 ? 116 : 138;
    const r1 = 152;
    s.line(
      (400 + Math.cos(a) * r0) * sx,
      (250 + Math.sin(a) * r0) * sy,
      (400 + Math.cos(a) * r1) * sx,
      (250 + Math.sin(a) * r1) * sy,
      i % 3 === 0 ? 2.6 : 1.3,
      hex('#e5ba68', i % 3 === 0 ? 0.9 : 0.5),
    );
  }
  // Dotted path leading toward North-East polar star
  s.quadCurve(p(165, 385), p(390, 290), p(628, 108), 2.4, hex('#7de2d1', 0.45), 4);
  // 4-point compass needle tilted toward polar star (52 deg)
  s.fillPoly(rotPts(400, 250, [[400, 132], [422, 250], [400, 250]], 50), hex('#f3cc7a'));
  s.fillPoly(rotPts(400, 250, [[400, 132], [378, 250], [400, 250]], 50), hex('#d48d46'));
  s.fillPoly(rotPts(400, 250, [[400, 368], [422, 250], [400, 250]], 50), hex('#3b5175'));
  s.fillPoly(rotPts(400, 250, [[400, 368], [378, 250], [400, 250]], 50), hex('#223352'));
  s.fillCircle(400 * sx, 250 * sy, 10, hex('#fff3d1'));
  // Polar beacon star
  s.radialGlow(628 * sx, 108 * sy, 52 * sx, [[0, hex('#fff3c4', 0.65)], [1, hex('#fff3c4', 0)]]);
  s.fillPoly(starPoly(628, 108, 24, 9, 4, -90), hex('#fff3c4'));
  return s.toPng();
}

const WORLDS = {
  lighthouse: { cover: lighthouseCover, shot: lighthouseShot },
  origami: { cover: origamiCover, shot: origamiShot },
  rhythm: { cover: rhythmCover, shot: rhythmShot },
  prism: { cover: prismCover, shot: prismShot },
  bridge: { cover: bridgeCover, shot: bridgeShot },
  nightmail: { cover: nightmailCover, shot: nightmailShot },
  sonar: { cover: sonarCover, shot: sonarShot },
};

export function makeGameCover(world) {
  const entry = WORLDS[world];
  if (!entry) throw new Error(`Bilinmeyen demo görsel dünyası: ${world}`);
  return entry.cover();
}

export function makeGameScreenshot(world, variant) {
  const entry = WORLDS[world];
  if (!entry) throw new Error(`Bilinmeyen demo görsel dünyası: ${world}`);
  return entry.shot(variant);
}
