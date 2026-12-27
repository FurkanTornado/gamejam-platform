/* Kazanan sayfası denemesi: kaydırma = zaman. ciz(ctx,w,h,t,zaman) saf bir çizimdir; t sahne konumudur. */
export const SON = 10.6;
const TAU = Math.PI * 2;
const C = {
  gece: '#0b0c14',
  lacivert: '#141829',
  kor: '#f05a32',
  bakir: '#c8863c',
  altin: '#f2b84b',
  krem: '#fff4da',
  koyu: '#17131a',
};

export type CriterionScoreTuple = [string, number];
export type WinnerSceneScores = [CriterionScoreTuple, CriterionScoreTuple, CriterionScoreTuple];

export const kis = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const ar = (t: number, a: number, b: number) => kis((t - a) / (b - a));
export const yum = (x: number) => x * x * (3 - 2 * x);
const kar = (a: number, b: number, k: number) => a + (b - a) * k;
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

export type PointerState = { fareX: number; fareY: number };

function disliYol(c: CanvasRenderingContext2D, x: number, y: number, r: number, n: number, a: number, derin = 0.13) {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const b = TAU / n;
    const s = a + i * b;
    const d = r * (1 - derin);
    c.lineTo(x + Math.cos(s) * d, y + Math.sin(s) * d);
    c.lineTo(x + Math.cos(s + b * 0.18) * r, y + Math.sin(s + b * 0.18) * r);
    c.lineTo(x + Math.cos(s + b * 0.48) * r, y + Math.sin(s + b * 0.48) * r);
    c.lineTo(x + Math.cos(s + b * 0.66) * d, y + Math.sin(s + b * 0.66) * d);
  }
  c.closePath();
}

function halkaDisli(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  n: number,
  a: number,
  ic: number,
  dolgu: string,
  cizgi: string,
  kal: number,
) {
  disliYol(c, x, y, r, n, a);
  c.moveTo(x + r * ic, y);
  c.arc(x, y, r * ic, 0, TAU, true);
  c.fillStyle = dolgu;
  c.fill('evenodd');
  c.strokeStyle = cizgi;
  c.lineWidth = kal;
  c.stroke();
}

function isik(c: CanvasRenderingContext2D, x: number, y: number, r: number, renk: string, a: number) {
  if (a <= 0 || r <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(renk, a));
  g.addColorStop(0.45, rgba(renk, a * 0.35));
  g.addColorStop(1, rgba(renk, 0));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

function kisi(c: CanvasRenderingContext2D, x: number, y: number, u: number, renk: string, a: number, faz = 0, yuru = 0, hale = 0) {
  c.save();
  c.globalAlpha *= a;
  if (hale) {
    isik(c, x, y - 9 * u, 17 * u, renk, 0.5 * hale);
  }
  const s = Math.sin(faz) * yuru;
  const zip = Math.abs(Math.cos(faz)) * yuru * 0.5 * u;
  c.strokeStyle = c.fillStyle = renk;
  c.lineCap = 'round';
  c.lineWidth = 1.35 * u;
  c.beginPath();
  c.moveTo(x - 0.7 * u, y - 5 * u - zip);
  c.lineTo(x - 0.9 * u + s * 2.6 * u, y - 0.6 * u - Math.max(0, -s) * 1.1 * u);
  c.moveTo(x + 0.7 * u, y - 5 * u - zip);
  c.lineTo(x + 0.9 * u - s * 2.6 * u, y - 0.6 * u - Math.max(0, s) * 1.1 * u);
  c.stroke();
  c.beginPath();
  c.moveTo(x - 1.35 * u, y - 12 * u - zip);
  c.lineTo(x + 1.35 * u, y - 12 * u - zip);
  c.lineTo(x + 2.5 * u, y - 4 * u - zip);
  c.lineTo(x - 2.5 * u, y - 4 * u - zip);
  c.closePath();
  c.fill();
  c.beginPath();
  c.arc(x + 0.25 * u * yuru, y - 14.8 * u - zip, 2.15 * u, 0, TAU);
  c.fill();
  c.restore();
}

function kadran(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  o: { saat: number; dk: number; don: number; ac?: number; yuz?: number; hale?: number },
) {
  const { saat, dk, don, ac = 1, yuz = 1 } = o;
  c.save();
  c.lineJoin = 'round';
  const hal = ac * yuz * yuz * (o.hale ?? 1);
  isik(c, x, y, r * 2.5, C.kor, 0.5 * hal);
  isik(c, x, y, r * 1.5, C.altin, 0.24 * hal);
  c.globalAlpha = yuz;
  disliYol(c, x, y, r * 1.2, 26, don, 0.12);
  c.fillStyle = '#17141b';
  c.fill();
  c.strokeStyle = rgba(C.altin, 0.3 + 0.7 * ac);
  c.lineWidth = Math.max(1.5, r * 0.012);
  c.stroke();
  c.beginPath();
  c.arc(x, y, r * 0.86, 0, TAU);
  c.fillStyle = '#100f18';
  c.fill();
  c.strokeStyle = rgba(C.kor, 0.25 + 0.75 * ac);
  c.lineWidth = r * 0.014;
  c.stroke();
  c.setLineDash([r * 0.1, r * 0.07]);
  c.lineDashOffset = -don * r * 0.6;
  c.beginPath();
  c.arc(x, y, r * 0.55, 0, TAU);
  c.strokeStyle = rgba(C.altin, 0.2 + 0.55 * ac);
  c.lineWidth = r * 0.012;
  c.stroke();
  c.setLineDash([]);
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * TAU;
    const b = i % 5 === 0;
    c.beginPath();
    c.moveTo(x + Math.sin(a) * r * (b ? 0.7 : 0.77), y - Math.cos(a) * r * (b ? 0.7 : 0.77));
    c.lineTo(x + Math.sin(a) * r * 0.81, y - Math.cos(a) * r * 0.81);
    c.strokeStyle = rgba(b ? C.krem : C.bakir, (b ? 0.35 : 0.2) + 0.5 * ac);
    c.lineWidth = r * (b ? 0.022 : 0.008);
    c.stroke();
  }
  const ibre = (a: number, u: number, k: number, renk: string) => {
    c.beginPath();
    c.moveTo(x - Math.sin(a) * r * 0.12, y + Math.cos(a) * r * 0.12);
    c.lineTo(x + Math.sin(a) * r * u, y - Math.cos(a) * r * u);
    c.lineCap = 'round';
    c.lineWidth = r * k;
    c.strokeStyle = renk;
    c.stroke();
  };
  ibre(saat, 0.42, 0.05, C.kor);
  ibre(dk, 0.64, 0.032, C.krem);
  c.beginPath();
  c.arc(x, y, r * 0.055, 0, TAU);
  c.fillStyle = C.krem;
  c.fill();
  c.restore();
}

function toz(c: CanvasRenderingContext2D, w: number, h: number, zaman: number, n: number, a: number, kay = 0) {
  for (let i = 0; i < n; i++) {
    const v = 0.35 + (i % 7) / 9;
    const x = (((i * 137.5 + kay * v) % w) + w) % w;
    const y = (((i * 89.3 - zaman * 9 * v) % h) + h) % h;
    c.fillStyle = rgba(i % 3 ? C.altin : C.krem, a * (0.25 + 0.5 * Math.abs(Math.sin(zaman * 0.6 + i))));
    c.beginPath();
    c.arc(x, y, 0.7 + (i % 4) * 0.55, 0, TAU);
    c.fill();
  }
}

/* 1–2: kule ve saatin içi */
function kule(c: CanvasRenderingContext2D, w: number, h: number, t: number, zaman: number, pointer: PointerState) {
  const { fareX, fareY } = pointer;
  const dik = h > w;
  const m = Math.min(w, h);
  const ac = yum(ar(t, 0.3, 1.05));
  const z = ar(t, 1.65, 3.35);
  const kam = 4.12 * Math.pow(yum(z), 1.15);
  const c0 = dik ? [w * 0.5, h * 0.34] : [w * 0.72, h * 0.42];
  const mk = yum(ar(z, 0, 0.4));
  const cx = kar(c0[0], w / 2, mk) + fareX * 10 * (1 - mk);
  const cy = kar(c0[1], h / 2, mk) + fareY * 8 * (1 - mk);
  const R = m * (dik ? 0.36 : 0.33);
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0a0b13');
  g.addColorStop(1, '#12101a');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  /* arka kemerler */
  c.save();
  const s1 = 1 + kam * 0.25;
  c.translate(cx, cy);
  c.scale(s1, s1);
  c.translate(-cx - fareX * 6, -cy);
  c.globalAlpha = (0.12 + 0.38 * ac) * (1 - ar(z, 0.1, 0.45));
  for (let i = -3; i < 4; i++) {
    const x = w / 2 + i * m * 0.46;
    const b = m * 0.17;
    const y = h * 0.2;
    c.beginPath();
    c.moveTo(x - b, h);
    c.lineTo(x - b, y);
    c.arc(x, y, b, Math.PI, 0);
    c.lineTo(x + b, h);
    c.fillStyle = rgba('#28304f', 0.4);
    c.fill();
    c.strokeStyle = rgba(C.bakir, 0.35);
    c.lineWidth = 1.5;
    c.stroke();
  }
  c.restore();
  /* saatin arkasındaki dişli tüneli */
  if (z > 0.02) {
    const uz = 4.28;
    const or = (R * 0.62 * uz) / (uz - kam);
    c.save();
    c.beginPath();
    c.arc(cx, cy, Math.min(or, Math.hypot(w, h)), 0, TAU);
    c.clip();
    oda(c, w, h, 3.35, zaman, pointer);
    c.fillStyle = rgba(C.gece, 0.6 * (1 - ar(z, 0.25, 0.8)));
    c.fillRect(0, 0, w, h);
    c.restore();
    isik(c, cx, cy, or * 2.1, C.altin, 0.34 * ar(z, 0.05, 0.3) * (1 - ar(z, 0.7, 1)));
    for (let i = 6; i >= 1; i--) {
      const d = 1 + 0.5 * i;
      if (kam >= d - 0.03) continue;
      const s = d / (d - kam);
      if (s > 16) continue;
      const a = (1 - ar(s, 4.5, 15)) * ar(z, 0.04, 0.2);
      c.save();
      c.globalAlpha = a;
      halkaDisli(
        c,
        cx + Math.sin(i * 2.2) * R * 0.05 * s,
        cy + Math.cos(i * 1.7) * R * 0.05 * s,
        R * 1.2 * s,
        22 + i * 2,
        (i % 2 ? 1 : -1) * (z * 2.1 + zaman * 0.05) + i,
        0.7,
        ['#0f0e16', '#14121b', '#1a1620', '#211a22', '#291d22', '#33211f'][i - 1],
        i % 2 ? C.bakir : C.kor,
        Math.max(1.5, R * 0.008 * s),
      );
      c.restore();
    }
  }
  /* saat */
  if (kam < 0.97) {
    const s = 1 / (1 - kam);
    const yuz = 1 - ar(s, 1.5, 5);
    const tik = Math.floor(zaman) + Math.min(1, (zaman % 1) * 7);
    kadran(c, cx, cy, R * s, {
      saat: -2.05 + t * 0.35,
      dk: 0.4 + (tik * TAU) / 60 + t * 2.1,
      don: tik * 0.03 + t * 0.4,
      ac: 0.1 + 0.9 * ac,
      yuz,
      hale: 1 - ar(s, 1, 2.2),
    });
  }
  /* zemin ve üç siluet */
  const y0 = h * (dik ? 0.6 : 0.8);
  const s = 1 / (1 - Math.min(0.93, kam));
  const a = 1 - ar(s, 1.6, 3.6);
  if (a > 0) {
    c.save();
    c.globalAlpha = a;
    c.translate(cx, cy);
    c.scale(s, s);
    c.translate(-cx, -cy);
    const fx = dik ? w * 0.5 : w * 0.8;
    const u = m * 0.0076;
    c.strokeStyle = rgba(C.altin, 0.15 + 0.6 * ac);
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-w, y0);
    c.lineTo(w * 2, y0);
    c.stroke();
    const yg = c.createLinearGradient(0, y0, 0, h);
    yg.addColorStop(0, '#0d0c13');
    yg.addColorStop(1, '#08080e');
    c.fillStyle = yg;
    c.fillRect(-w, y0 + 1, w * 3, h);
    kisi(c, fx - 13 * u, y0, u, C.bakir, ac * 0.55);
    kisi(c, fx - 1 * u, y0, u, C.kor, ac * 0.8);
    kisi(c, fx + 11 * u, y0, u, C.krem, 0.25 + 0.75 * ac, 0, 0, ac);
    c.restore();
  }
  toz(c, w, h, zaman, 46, 0.7 * ac * (1 - z));
}

/* 3: oyunun fikri. Yankı, oyuncunun üç birim önceki hâlidir. */
const YOL: ReadonlyArray<[number, number]> = [
  [0, 6],
  [1.7, 52],
  [3.2, 52],
  [4.8, 108],
  [5.55, 108],
  [8, 176],
];
const yol = (s: number) => {
  if (s <= 0) return YOL[0][1];
  for (let i = 1; i < YOL.length; i++) {
    if (s <= YOL[i][0]) {
      const [a, x] = YOL[i - 1];
      const [b, y] = YOL[i];
      return kar(x, y, yum((s - a) / (b - a)) * 0.35 + ((s - a) / (b - a)) * 0.65);
    }
  }
  return 176;
};
const yurur = (s: number) => (s > 0 && s < 8 && Math.abs(yol(s + 0.04) - yol(s - 0.04)) > 0.3 ? 1 : 0);

function oda(c: CanvasRenderingContext2D, w: number, h: number, t: number, zaman: number, pointer: PointerState) {
  const { fareX } = pointer;
  const dik = h > w;
  const u = dik ? Math.min(h / 128, w / 90) : h / 92;
  const y0 = h * (dik ? 0.66 : 0.78);
  const s = ar(t, 3.45, 6.95) * 8;
  const px = yol(s);
  const ex = yol(s - 3);
  const ox = yol(s - 1.5);
  const plakada = (x: number) => x > 45 && x < 59;
  const ben = plakada(px);
  const yan = s > 3 && plakada(ex);
  const acma = yum(Math.max(ar(s, 1.5, 1.9) * (1 - ar(s, 3.45, 3.9)), ar(s, 4.6, 5.15) * (1 - ar(s, 6.55, 7))));
  const gen = w / u;
  const izle = px - gen * (dik ? 0.34 : 0.42);
  const ikili = 84 - gen / 2;
  const kam = kar(kar(izle, Math.min(izle, ikili), yum(ar(s, 3.2, 4.6))), px - gen * 0.42, yum(ar(s, 6.15, 7.6))) + fareX * 1.2;
  const X = (x: number, k = 1) => (x - kam * k) * u;
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#161c3b');
  g.addColorStop(0.55, '#211a2b');
  g.addColorStop(1, '#3a1b1c');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  for (let i = -1; i < 9; i++) {
    const x = X(i * 44, 0.35);
    const b = 15 * u;
    const y = y0 - 46 * u;
    c.beginPath();
    c.moveTo(x - b, y0);
    c.lineTo(x - b, y);
    c.arc(x, y, b, Math.PI, 0);
    c.lineTo(x + b, y0);
    c.fillStyle = 'rgba(52,64,112,.2)';
    c.fill();
    c.strokeStyle = rgba(C.bakir, 0.24);
    c.lineWidth = 1.4;
    c.stroke();
    c.beginPath();
    c.moveTo(x - 6 * u, 0);
    c.lineTo(x + 9 * u, 0);
    c.lineTo(x + 38 * u, y0);
    c.lineTo(x + 4 * u, y0);
    c.closePath();
    const lg = c.createLinearGradient(0, 0, 0, y0);
    lg.addColorStop(0, 'rgba(255,226,160,.13)');
    lg.addColorStop(1, 'rgba(255,226,160,0)');
    c.fillStyle = lg;
    c.fill();
  }
  [
    [30, -52, 13, 18],
    [52, -63, 9, 12],
    [96, -58, 16, 22],
    [150, -50, 20, 26],
    [176, -66, 11, 14],
  ].forEach(([x, y, r, n], i) => {
    const a = (i % 2 ? -1 : 1) * (s * 0.55 + acma * 0.8) + i;
    halkaDisli(
      c,
      X(x, 0.7) + 18 * u,
      y0 + y * u,
      r * u,
      n,
      a,
      0.34,
      '#1d1822',
      rgba(i % 2 ? C.kor : C.bakir, 0.75),
      Math.max(1.3, 0.28 * u),
    );
  });
  isik(c, X(160), y0 - 26 * u, 72 * u, C.kor, 0.5);
  /* sarkaç */
  const sx = X(84, 0.85);
  const sa = Math.sin(zaman * 1.5) * 0.3;
  const sl = 58 * u;
  c.strokeStyle = C.bakir;
  c.lineWidth = 0.6 * u;
  c.beginPath();
  c.moveTo(sx, -4 * u);
  c.lineTo(sx + Math.sin(sa) * sl, Math.cos(sa) * sl - 4 * u);
  c.stroke();
  c.beginPath();
  c.arc(sx + Math.sin(sa) * sl, Math.cos(sa) * sl - 4 * u, 4 * u, 0, TAU);
  c.fillStyle = '#1a1419';
  c.fill();
  c.strokeStyle = C.altin;
  c.lineWidth = 0.7 * u;
  c.stroke();
  c.beginPath();
  c.arc(sx + Math.sin(sa) * sl, Math.cos(sa) * sl - 4 * u, 1.8 * u, 0, TAU);
  c.fillStyle = C.kor;
  c.fill();
  /* zemin */
  c.fillStyle = '#0c0b11';
  c.fillRect(0, y0, w, h - y0);
  c.strokeStyle = rgba(C.altin, 0.8);
  c.lineWidth = 0.35 * u;
  c.beginPath();
  c.moveTo(0, y0);
  c.lineTo(w, y0);
  c.stroke();
  /* kablo */
  c.save();
  c.setLineDash(acma > 0.1 ? [] : [1.6 * u, 1.6 * u]);
  c.strokeStyle = acma > 0.1 ? rgba(C.altin, 0.4 + 0.6 * acma) : rgba(C.bakir, 0.5);
  c.lineWidth = (0.35 + acma * 0.3) * u;
  c.beginPath();
  c.moveTo(X(52), y0 + 1.4 * u);
  c.lineTo(X(52), y0 + 5 * u);
  c.lineTo(X(118), y0 + 5 * u);
  c.lineTo(X(118), y0);
  c.stroke();
  c.restore();
  /* plaka */
  const bas = ben || yan;
  if (bas) isik(c, X(52), y0, 24 * u, C.altin, 0.6);
  c.fillStyle = bas ? '#ffe08a' : C.bakir;
  c.fillRect(X(45), y0 - (bas ? 0.7 : 1.7) * u, 14 * u, (bas ? 0.7 : 1.7) * u);
  /* kapı */
  const kx = X(115.5);
  const kh = 26 * u;
  c.fillStyle = '#15121a';
  c.fillRect(kx - 1.8 * u, 0, 8.6 * u, y0 - kh);
  c.strokeStyle = rgba(C.bakir, 0.7);
  c.lineWidth = 0.3 * u;
  c.strokeRect(kx - 1.8 * u, -9, 8.6 * u, y0 - kh + 9);
  c.save();
  c.beginPath();
  c.rect(kx - 3 * u, y0 - kh - 0.2 * u, 12 * u, kh);
  c.clip();
  c.fillStyle = '#2b1c1a';
  c.strokeStyle = acma > 0.5 ? C.altin : C.kor;
  c.lineWidth = 0.55 * u;
  const ky = y0 - kh - acma * kh * 0.9;
  c.fillRect(kx, ky, 5 * u, kh);
  c.strokeRect(kx, ky, 5 * u, kh);
  c.beginPath();
  c.moveTo(kx + 2.5 * u, ky + 3 * u);
  c.lineTo(kx + 2.5 * u, ky + kh - 3 * u);
  c.stroke();
  c.restore();
  /* sondaki saat */
  const qx = X(188);
  c.fillStyle = '#15121a';
  c.strokeStyle = C.altin;
  c.lineWidth = 0.35 * u;
  c.fillRect(qx - 4 * u, y0 - 14 * u, 8 * u, 14 * u);
  c.strokeRect(qx - 4 * u, y0 - 14 * u, 8 * u, 14 * u);
  kadran(c, qx, y0 - 24 * u, 8.6 * u, { saat: -0.45, dk: -1 + ar(s, 6.5, 8), don: s * 0.5, ac: 0.75 });
  /* kişiler */
  if (s > 1.55) kisi(c, X(ox), y0, u, C.kor, 0.38 * ar(s, 1.55, 2.1), ox * 0.52, yurur(s - 1.5));
  if (s > 3.02) kisi(c, X(ex), y0 - (yan ? 0.7 * u : 0), u, C.altin, 0.92 * ar(s, 3.02, 3.4), ex * 0.52, yurur(s - 3), 1);
  kisi(c, X(px), y0 - (ben ? 0.7 * u : 0), u, C.krem, 1, px * 0.52, yurur(s), 1);
  /* ön sütunlar */
  [-70, 226, 330].forEach((x) => {
    const k = X(x, 1.45) + 20 * u;
    const q = c.createLinearGradient(k, 0, k + 13 * u, 0);
    q.addColorStop(0, 'rgba(6,6,10,0)');
    q.addColorStop(0.25, 'rgba(6,6,10,.94)');
    q.addColorStop(0.8, 'rgba(6,6,10,.94)');
    q.addColorStop(1, 'rgba(6,6,10,0)');
    c.fillStyle = q;
    c.fillRect(k, 0, 13 * u, h);
  });
  const ust = c.createLinearGradient(0, 0, 0, h * 0.42);
  ust.addColorStop(0, 'rgba(9,9,16,.82)');
  ust.addColorStop(0.6, 'rgba(9,9,16,.5)');
  ust.addColorStop(1, 'rgba(9,9,16,0)');
  c.globalAlpha = ar(t, 3.35, 3.7);
  c.fillStyle = ust;
  c.fillRect(0, 0, w, h * 0.42);
  c.globalAlpha = 1;
  toz(c, w, h, zaman, 40, 0.55, -kam * u);
}

/* 4: jüri dişlileri */
export const doluluk = (t: number, i: number) => yum(ar(t, 7.55 + i * 0.26, 8.2 + i * 0.26));
function juriYer(w: number, h: number) {
  const dik = h > w;
  const k = dik ? Math.min(w * 0.0118, h * 0.0066) : Math.min(h * 0.0123, w * 0.0074);
  const n = [20, 16, 18];
  const r = n.map((x) => x * k);
  if (dik) {
    const x = w * 0.4;
    const y = h * 0.1 + r[0];
    const a: [number, number] = [x, y];
    const b: [number, number] = [x + Math.cos(0.55) * (r[0] + r[1]) * 0.95, y + Math.sin(0.55) * (r[0] + r[1]) * 0.95];
    const d: [number, number] = [b[0] + Math.cos(2.3) * (r[1] + r[2]) * 0.95, b[1] + Math.sin(2.3) * (r[1] + r[2]) * 0.95];
    return { n, r, p: [a, b, d] };
  }
  const a: [number, number] = [w * 0.4, h * 0.33];
  const b: [number, number] = [a[0] + Math.cos(0.5) * (r[0] + r[1]) * 0.95, a[1] + Math.sin(0.5) * (r[0] + r[1]) * 0.95];
  const d: [number, number] = [b[0] + Math.cos(-0.62) * (r[1] + r[2]) * 0.95, b[1] + Math.sin(-0.62) * (r[1] + r[2]) * 0.95];
  return { n, r, p: [a, b, d] };
}

function juri(c: CanvasRenderingContext2D, w: number, h: number, t: number, zaman: number, puan: WinnerSceneScores) {
  const g = c.createRadialGradient(w * 0.6, h * 0.4, 0, w * 0.6, h * 0.4, Math.max(w, h) * 0.8);
  g.addColorStop(0, '#2b1820');
  g.addColorStop(0.6, '#12111c');
  g.addColorStop(1, C.gece);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const { n, r, p } = juriYer(w, h);
  const don = (t - 7) * 1.5;
  toz(c, w, h, zaman, 40, 0.5);
  p.forEach(([x, y], i) => {
    const gir = yum(ar(t, 7.05 + i * 0.14, 7.6 + i * 0.14));
    const R = r[i] * kar(0.55, 1, gir);
    const f = doluluk(t, i);
    const a = (i % 2 ? -1 : 1) * ((don * 20) / n[i]) + (i % 2 ? 0.17 : 0);
    if (gir <= 0) return;
    c.save();
    c.globalAlpha = gir;
    isik(c, x, y, R * 1.9, C.kor, 0.16 + 0.26 * f);
    disliYol(c, x, y, R * 1.05, n[i], a, 0.14);
    c.fillStyle = '#1b1720';
    c.fill();
    c.strokeStyle = rgba(C.bakir, 0.9);
    c.lineWidth = R * 0.018;
    c.stroke();
    c.beginPath();
    c.arc(x, y, R * 0.72, 0, TAU);
    c.strokeStyle = 'rgba(255,244,218,.1)';
    c.lineWidth = R * 0.09;
    c.stroke();
    c.beginPath();
    c.arc(x, y, R * 0.72, -Math.PI / 2, -Math.PI / 2 + (TAU * f * puan[i][1]) / 100);
    c.strokeStyle = C.altin;
    c.lineCap = 'round';
    c.stroke();
    c.fillStyle = C.krem;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `800 ${R * 0.36}px ui-sans-serif,-apple-system,"Segoe UI",sans-serif`;
    c.fillText((puan[i][1] * f).toFixed(2).replace('.', ','), x, y - R * 0.07);
    c.fillStyle = '#cbbda6';
    c.font = `600 ${R * 0.165}px ui-sans-serif,-apple-system,"Segoe UI",sans-serif`;
    c.fillText(puan[i][0], x, y + R * 0.25);
    c.restore();
  });
}

/* 5: on iki */
function son(c: CanvasRenderingContext2D, w: number, h: number, t: number, zaman: number, pointer: PointerState) {
  const { fareX, fareY } = pointer;
  const dik = h > w;
  const m = Math.min(w, h);
  const k = yum(ar(t, 9.05, 9.95));
  const vur = ar(t, 9.9, 10.35);
  const x = w / 2 + fareX * 8;
  const y = h * (dik ? 0.3 : 0.3) + fareY * 6;
  const R = m * (dik ? 0.31 : 0.2) * kar(1.6, 1, k);
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#181325');
  g.addColorStop(0.6, '#2c1719');
  g.addColorStop(1, '#0d0b10');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.save();
  c.translate(x, y);
  c.rotate(zaman * 0.03);
  for (let i = 0; i < 18; i++) {
    c.rotate(TAU / 18);
    const q = c.createLinearGradient(0, 0, 0, -Math.max(w, h));
    q.addColorStop(0, rgba(C.altin, 0.2 * vur));
    q.addColorStop(1, rgba(C.altin, 0));
    c.fillStyle = q;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-Math.max(w, h) * 0.085, -Math.max(w, h));
    c.lineTo(Math.max(w, h) * 0.085, -Math.max(w, h));
    c.fill();
  }
  c.restore();
  isik(c, x, y, R * (2.4 + vur * 1.6), C.altin, 0.18 + 0.4 * vur);
  halkaDisli(c, x - R * 1.95, y + R * 0.55, R * 0.82, 18, -t * 1.1, 0.35, '#1d1720', rgba(C.bakir, 0.8), R * 0.014);
  halkaDisli(c, x + R * 1.88, y - R * 0.35, R * 0.68, 15, -t * 1.3, 0.35, '#1d1720', rgba(C.kor, 0.8), R * 0.014);
  kadran(c, x, y, R, { saat: -1.3 * (1 - k), dk: -TAU * 1.5 * (1 - k), don: t * 0.9, ac: 1 });
  toz(c, w, h, zaman, 60, 0.4 + 0.5 * vur);
}

/* Konfeti: tetiklenme anından beri geçen süreye bağlı */
const PAR = Array.from({ length: 150 }, (_, i) => ({
  x: ((i * 73) % 151) / 150 - 0.5,
  v: 0.75 + ((i * 37) % 50) / 50,
  r: (i * 2.399) % TAU,
  s: 5 + (i % 5) * 2.2,
  f: [C.altin, C.kor, '#5b6cd8', '#3f9a7c', C.krem][i % 5],
}));

export function konfeti(c: CanvasRenderingContext2D, w: number, h: number, g: number, a: number) {
  if (g < 0 || g > 4.6 || a <= 0) return;
  const m = Math.min(w, h);
  c.save();
  for (const p of PAR) {
    const y = h * 0.5 - Math.sin(Math.min(1.57, g * 1.9)) * h * 0.52 * p.v + g * g * h * 0.085 * (1.5 - p.v * 0.4);
    const x = w * 0.5 + p.x * w * 1.15 * (1 - Math.exp(-g * 2.6)) + Math.sin(g * 3 + p.r) * 12;
    c.save();
    c.translate(x, y);
    c.rotate(p.r + g * 4 * (p.x > 0 ? 1 : -1));
    c.scale(1, Math.cos(g * 6 + p.r));
    c.globalAlpha = (1 - ar(g, 3.2, 4.6)) * a;
    c.fillStyle = p.f;
    const s = p.s * Math.max(0.8, m / 800);
    c.fillRect(-s / 2, -s * 0.8, s, s * 1.6);
    c.restore();
  }
  c.restore();
}

export function ciz(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  zaman: number,
  puan: WinnerSceneScores,
  pointer: PointerState,
) {
  c.clearRect(0, 0, w, h);
  if (t < 3.35) kule(c, w, h, t, zaman, pointer);
  else if (t < 7.35) {
    oda(c, w, h, t, zaman, pointer);
    const k = yum(ar(t, 6.85, 7.35));
    if (k > 0) {
      c.fillStyle = rgba(C.gece, k);
      c.fillRect(0, 0, w, h);
    }
  } else if (t < 9.2) {
    juri(c, w, h, t, zaman, puan);
    const a = 1 - ar(t, 7.35, 7.55);
    if (a > 0) {
      c.fillStyle = rgba(C.gece, a * 0.9);
      c.fillRect(0, 0, w, h);
    }
    const b = yum(ar(t, 8.95, 9.2));
    if (b > 0) {
      c.fillStyle = rgba(C.gece, b);
      c.fillRect(0, 0, w, h);
    }
  } else {
    son(c, w, h, t, zaman, pointer);
    const a = 1 - ar(t, 9.2, 9.45);
    if (a > 0) {
      c.fillStyle = rgba(C.gece, a);
      c.fillRect(0, 0, w, h);
    }
  }
  const v = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.hypot(w, h) * 0.62);
  v.addColorStop(0, 'rgba(5,5,9,0)');
  v.addColorStop(1, 'rgba(5,5,9,.62)');
  c.fillStyle = v;
  c.fillRect(0, 0, w, h);
}
