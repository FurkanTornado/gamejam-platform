export function buildYankiSaatiHtml5Entries() {
  const indexHtml = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Yankı Saati</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<div class="shell" id="shell">
  <header class="hud" aria-label="Oyun durumu">
    <div class="hud-left">
      <strong class="title">Yankı Saati</strong>
      <span class="status" id="status" aria-live="polite">Plakaya bas, yankın kapıyı açsın.</span>
    </div>
    <div class="hud-right">
      <span class="chip" id="echo-chip">Yankı: hazır</span>
      <span class="chip timer" id="timer">00:00</span>
    </div>
  </header>

  <main class="stage" aria-label="Yankı Saati oyun alanı">
    <canvas id="game" width="960" height="540" tabindex="0" aria-label="Saat kulesi bulmaca odası"></canvas>

    <div class="win-overlay" id="win-overlay" hidden role="dialog" aria-modal="false" aria-labelledby="win-title">
      <div class="win-card">
        <p class="win-badge">12:00 · SENKRONİZE</p>
        <h1 id="win-title">Saat Kulesi Çalıştı!</h1>
        <p class="win-text" id="win-stats">Yankınla kapıyı açıp kule saatini çalıştırdın.</p>
        <button type="button" class="win-btn" id="btn-play-again">Yeniden oyna</button>
      </div>
    </div>
  </main>

  <div class="touch-controls" aria-label="Dokunmatik kontroller">
    <div class="touch-group">
      <button type="button" class="touch-btn" id="btn-left" aria-label="Sola git" data-action="left">◀</button>
      <button type="button" class="touch-btn" id="btn-right" aria-label="Sağa git" data-action="right">▶</button>
    </div>
    <div class="touch-group">
      <button type="button" class="touch-btn touch-echo" id="btn-echo" aria-label="Yankı bırak">Yankı</button>
      <button type="button" class="touch-btn touch-reset" id="btn-reset" aria-label="Yeniden başlat">↻</button>
    </div>
  </div>

  <footer class="help-bar" aria-label="Kontroller">
    <span><kbd>A</kbd>/<kbd>D</kbd> veya <kbd>←</kbd>/<kbd>→</kbd> hareket</span>
    <span><kbd>W</kbd>/<kbd>↑</kbd> zıpla</span>
    <span><kbd>Boşluk</kbd> yankı bırak</span>
    <span><kbd>R</kbd> sıfırla</span>
    <span class="help-actions">
      <button type="button" class="mini-btn" id="mini-echo">Yankı (Boşluk)</button>
      <button type="button" class="mini-btn" id="mini-reset">Sıfırla (R)</button>
    </span>
  </footer>
</div>
<script type="module" src="game.js"></script>
</body>
</html>
`;

  const styleCss = `* {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}

html,
body {
  margin: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #10121b;
  color: #fff3d6;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

.shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: radial-gradient(circle at 68% 44%, #2a1c17 0%, #15141e 55%, #0e1018 100%);
}

.hud {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  background: rgba(16, 14, 22, 0.9);
  border-bottom: 1px solid rgba(242, 184, 75, 0.28);
  font-size: 13px;
  flex-shrink: 0;
  min-width: 0;
}

.hud-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.hud-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.title {
  color: #f2b84b;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.status {
  color: #f7ebd2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chip {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(242, 184, 75, 0.35);
  background: rgba(36, 26, 22, 0.85);
  color: #ffd98a;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.timer {
  font-variant-numeric: tabular-nums;
  color: #fff3d6;
}

.stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
}

#game {
  display: block;
  max-width: 100%;
  max-height: 100%;
  aspect-ratio: 16 / 9;
  outline: none;
  touch-action: none;
}

.help-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px 14px;
  padding: 6px 12px;
  background: rgba(16, 14, 22, 0.92);
  border-top: 1px solid rgba(242, 184, 75, 0.24);
  font-size: 12px;
  color: #d8c7a6;
  flex-shrink: 0;
}

.help-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

kbd {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(242, 184, 75, 0.45);
  background: #231b1f;
  color: #ffe7b0;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
}

.mini-btn {
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid rgba(242, 184, 75, 0.5);
  background: #291e1b;
  color: #ffe7b0;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.mini-btn:hover,
.mini-btn:focus-visible {
  background: #3e2b22;
  outline: 2px solid #f2b84b;
  outline-offset: 1px;
}

.touch-controls {
  display: none;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  background: rgba(16, 14, 22, 0.94);
  border-top: 1px solid rgba(242, 184, 75, 0.28);
  z-index: 4;
}

.touch-group {
  display: flex;
  gap: 6px;
}

.touch-btn {
  min-width: 44px;
  height: 36px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1.5px solid rgba(242, 184, 75, 0.65);
  background: rgba(34, 24, 22, 0.94);
  color: #fff3d6;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  touch-action: none;
  user-select: none;
}

.touch-btn:active,
.touch-btn.active {
  background: rgba(242, 184, 75, 0.92);
  color: #17131a;
}

.touch-echo {
  font-size: 12px;
  border-color: rgba(240, 90, 50, 0.82);
  color: #ffe0a3;
}

.touch-reset {
  min-width: 38px;
  font-size: 15px;
}

.win-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 12px;
  background: rgba(14, 12, 18, 0.68);
  z-index: 10;
}

.win-overlay[hidden] {
  display: none;
}

.win-card {
  width: min(100%, 380px);
  padding: 18px 20px;
  border-radius: 14px;
  border: 1.5px solid #f2b84b;
  background: linear-gradient(160deg, rgba(35, 25, 24, 0.96), rgba(18, 17, 26, 0.96));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
  text-align: center;
}

.win-badge {
  margin: 0 0 4px;
  color: #f2b84b;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.14em;
}

.win-card h1 {
  margin: 0 0 6px;
  font-size: clamp(18px, 4.5vw, 24px);
  color: #fff6de;
}

.win-text {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.45;
  color: #e6d5b8;
}

.win-btn {
  padding: 8px 20px;
  border: 0;
  border-radius: 999px;
  background: #f2b84b;
  color: #191418;
  font: inherit;
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
}

.win-btn:hover,
.win-btn:focus-visible {
  background: #ffd478;
  outline: 2px solid #fff3d6;
  outline-offset: 2px;
}

@media (max-width: 640px), (max-height: 360px), (pointer: coarse) {
  .touch-controls {
    display: flex;
  }

  .help-bar {
    display: none;
  }

  .hud {
    padding: 3px 8px;
    font-size: 11px;
  }

  .chip {
    padding: 1px 6px;
    font-size: 10px;
  }

  .title {
    font-size: 11px;
  }

  .win-overlay {
    padding: 6px;
  }

  .win-card {
    width: min(100%, 300px);
    padding: 9px 12px;
    border-radius: 10px;
  }

  .win-badge {
    margin-bottom: 2px;
    font-size: 9px;
  }

  .win-card h1 {
    margin-bottom: 3px;
    font-size: 15px;
  }

  .win-text {
    margin-bottom: 7px;
    font-size: 11px;
    line-height: 1.3;
  }

  .win-btn {
    padding: 5px 14px;
    font-size: 11px;
  }
}

@media (max-width: 560px) and (max-height: 320px) {
  /* Fits cleanly inside the embedded mobile player container (220px visible height) */
  .shell {
    height: 218px;
  }

  .hud {
    padding: 2px 6px;
    gap: 4px;
    font-size: 10px;
  }

  .title {
    display: none;
  }

  .touch-controls {
    padding: 3px 6px;
  }

  .touch-btn {
    height: 32px;
    min-width: 40px;
    padding: 0 10px;
    font-size: 13px;
  }

  .touch-echo {
    font-size: 11px;
  }

  .touch-reset {
    min-width: 34px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .win-card {
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  }
}
`;

  const gameJs = `const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
const statusEl = document.querySelector('#status');
const echoChipEl = document.querySelector('#echo-chip');
const timerEl = document.querySelector('#timer');
const winOverlay = document.querySelector('#win-overlay');
const winStatsEl = document.querySelector('#win-stats');
const playAgainBtn = document.querySelector('#btn-play-again');
const btnLeft = document.querySelector('#btn-left');
const btnRight = document.querySelector('#btn-right');
const btnEcho = document.querySelector('#btn-echo');
const btnReset = document.querySelector('#btn-reset');
const miniEcho = document.querySelector('#mini-echo');
const miniReset = document.querySelector('#mini-reset');

const W = 960;
const H = 540;
const FLOOR_Y = 438;
const BALCONY = { x: 86, y: 300, w: 196, h: 20 };
const PLATE = { x: 186, w: 84 };
const GATE = { x: 572, w: 46, closedH: 150 };
const CLOCK_GOAL = { x: 808, y: FLOOR_Y - 58, r: 44 };
const PLAYER_R = 14;
const PLAYER_SPEED = 200;
const GRAVITY = 1350;
const JUMP_V = -515;
const ECHO_DELAY = 3.0;
const ANCHOR_DURATION = 6.5;
const GATE_OPEN_TIME = 0.45;
const GATE_BLOCK_HEIGHT = 98;
const FIXED_DT = 1 / 60;

const reducedMotionQuery = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

function isMotionReduced() {
  return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
}

const DUST = Array.from({ length: 18 }, (_, i) => ({
  baseX: 110 + ((i * 89) % 340),
  baseY: 45 + ((i * 67) % 350),
  r: 1.4 + (i % 3) * 0.7,
  phase: i * 1.13,
}));

const keys = new Set();
const touchHeld = { left: false, right: false };

const state = {
  t: 0,
  decorT: 0,
  won: false,
  winT: 0,
  echoCount: 0,
  player: { x: 108, y: FLOOR_Y, vx: 0, vy: 0, onGround: true, stride: 0, facing: 1 },
  history: [],
  anchor: null,
  plateActive: false,
  plateTimer: 0,
  gateProgress: 0,
  blockedPulse: 0,
  chimes: [],
  lastStatus: '',
  lastChip: '',
  lastTimer: '',
};

function resetGame() {
  state.t = 0;
  state.won = false;
  state.winT = 0;
  state.echoCount = 0;
  state.player = { x: 108, y: FLOOR_Y, vx: 0, vy: 0, onGround: true, stride: 0, facing: 1 };
  state.history = [{ t: 0, x: 108, y: FLOOR_Y, stride: 0 }];
  state.anchor = null;
  state.plateActive = false;
  state.plateTimer = 0;
  state.gateProgress = 0;
  state.blockedPulse = 0;
  state.chimes = [];
  winOverlay.hidden = true;
  updateHud(true);
}

function triggerEcho() {
  if (state.won) return;
  state.anchor = {
    x: state.player.x,
    y: state.player.y,
    remaining: ANCHOR_DURATION,
    total: ANCHOR_DURATION,
    stride: state.player.stride,
  };
  state.echoCount += 1;
  state.chimes.push({ x: state.player.x, y: state.player.y - 26, r: 10, alpha: 0.95 });
  updateHud(true);
}

function sampleHistory(targetTime) {
  if (state.history.length === 0 || targetTime < 0) return null;
  if (targetTime <= state.history[0].t) return state.history[0];
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    if (state.history[i].t <= targetTime) {
      const a = state.history[i];
      const b = state.history[i + 1];
      if (!b || b.t === a.t) return a;
      const u = Math.max(0, Math.min(1, (targetTime - a.t) / (b.t - a.t)));
      return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        stride: a.stride + (b.stride - a.stride) * u,
      };
    }
  }
  return state.history[0];
}

function isOnPlate(entity) {
  if (!entity) return false;
  return (
    Math.abs(entity.y - FLOOR_Y) < 10 &&
    entity.x + 12 >= PLATE.x &&
    entity.x - 12 <= PLATE.x + PLATE.w
  );
}

function formatTime(sec) {
  const whole = Math.max(0, Math.floor(sec));
  const m = String(Math.floor(whole / 60)).padStart(2, '0');
  const s = String(whole % 60).padStart(2, '0');
  return m + ':' + s;
}

function updateHud(force = false) {
  const timerText = formatTime(state.t);
  if (force || timerText !== state.lastTimer) {
    timerEl.textContent = timerText;
    state.lastTimer = timerText;
  }

  let status = 'Plakaya bas ve 3 sn bekle (veya Boşluk ile yankı bırak).';
  let chip = 'Yankı: ' + (state.t < ECHO_DELAY ? Math.ceil(ECHO_DELAY - state.t) + ' sn' : 'aktif');

  if (state.won) {
    status = 'Saat kulesi çalıştı! 12:00.';
    chip = 'Senkronize';
  } else if (state.anchor && state.anchor.remaining > 0) {
    chip = 'Yankı: ' + Math.ceil(state.anchor.remaining) + ' sn';
    if (isOnPlate(state.anchor) && state.gateProgress > 0.72) {
      status = state.player.x > GATE.x + GATE.w ? 'Saate dokun!' : 'Kapı açıldı! Geç!';
    } else if (isOnPlate(state.anchor)) {
      status = 'Yankı plakada, kapı kalkıyor…';
    } else {
      status = 'Plakaya geçip yankı bırak.';
    }
  } else if (state.plateActive && state.gateProgress > 0.72) {
    status = state.player.x > GATE.x + GATE.w ? 'Saate dokun!' : 'Kapı açık! Hemen geç!';
  } else if (state.blockedPulse > 0) {
    status = 'Kapı kilitli — plakada yankı gerekli.';
  } else if (isOnPlate(state.player)) {
    const held = Math.min(2, state.plateTimer).toFixed(1).replace('.', ',');
    status = state.plateTimer >= 1.5
      ? 'Şimdi kapıya koş — yankın plakada kalacak!'
      : 'Plakada bekle… (' + held + ' sn)';
  }

  if (force || status !== state.lastStatus) {
    statusEl.textContent = status;
    state.lastStatus = status;
  }
  if (force || chip !== state.lastChip) {
    echoChipEl.textContent = chip;
    state.lastChip = chip;
  }
}

function moveInput() {
  const left = keys.has('arrowleft') || keys.has('a') || touchHeld.left;
  const right = keys.has('arrowright') || keys.has('d') || touchHeld.right;
  return (right ? 1 : 0) - (left ? 1 : 0);
}

function wantJump() {
  return keys.has('arrowup') || keys.has('w');
}

function stepPhysics(dt) {
  const reduced = isMotionReduced();
  if (!reduced) state.decorT += dt;

  if (state.won) {
    state.winT += dt;
    return;
  }

  state.t += dt;
  const p = state.player;
  const dir = moveInput();
  p.vx = dir * PLAYER_SPEED;
  if (dir !== 0) {
    p.facing = dir;
    p.stride += dt * 9.5;
  }

  if (wantJump() && p.onGround) {
    p.vy = JUMP_V;
    p.onGround = false;
  }

  const prevY = p.y;
  p.vy += GRAVITY * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;

  p.x = Math.max(44, Math.min(W - 44, p.x));

  p.onGround = false;
  if (
    p.vy >= 0 &&
    prevY <= BALCONY.y + 4 &&
    p.y >= BALCONY.y &&
    p.x >= BALCONY.x &&
    p.x <= BALCONY.x + BALCONY.w
  ) {
    p.y = BALCONY.y;
    p.vy = 0;
    p.onGround = true;
  } else if (p.y >= FLOOR_Y) {
    p.y = FLOOR_Y;
    p.vy = 0;
    p.onGround = true;
  }

  // Record history for 3-second delayed echo
  state.history.push({ t: state.t, x: p.x, y: p.y, stride: p.stride });
  const cutoff = state.t - ECHO_DELAY - 1.5;
  while (state.history.length > 2 && state.history[1].t < cutoff) {
    state.history.shift();
  }

  // Update anchored echo lifetime
  if (state.anchor) {
    state.anchor.remaining -= dt;
    if (state.anchor.remaining <= 0) state.anchor = null;
  }

  // Evaluate plate activation (player, 3s trailing echo, or Space-anchored echo)
  const trailingEcho = sampleHistory(state.t - ECHO_DELAY);
  const playerOn = isOnPlate(p);
  const trailingOn = isOnPlate(trailingEcho);
  const anchorOn = isOnPlate(state.anchor);
  state.plateActive = playerOn || trailingOn || anchorOn;

  if (playerOn) state.plateTimer += dt;
  else state.plateTimer = 0;

  // Smooth gate lift
  const targetGate = state.plateActive ? 1 : 0;
  const gateStep = dt / GATE_OPEN_TIME;
  if (state.gateProgress < targetGate) {
    state.gateProgress = Math.min(1, state.gateProgress + gateStep);
  } else if (state.gateProgress > targetGate) {
    state.gateProgress = Math.max(0, state.gateProgress - gateStep * 1.15);
  }

  // Solid gate collision when gate is not raised enough to clear player
  const liftPx = state.gateProgress * 126;
  const gateBottom = FLOOR_Y - liftPx;
  const playerTop = p.y - 54;
  if (gateBottom > playerTop + 8 && FLOOR_Y - gateBottom < GATE_BLOCK_HEIGHT) {
    const leftEdge = GATE.x - PLAYER_R;
    const rightEdge = GATE.x + GATE.w + PLAYER_R;
    if (p.x > leftEdge && p.x < rightEdge) {
      if (p.x < GATE.x + GATE.w / 2) {
        p.x = leftEdge;
        state.blockedPulse = 0.9;
      } else {
        p.x = rightEdge;
      }
    }
  } else if (gateBottom > playerTop + 8) {
    // Still slightly too low to walk under
    const leftEdge = GATE.x - PLAYER_R;
    const rightEdge = GATE.x + GATE.w + PLAYER_R;
    if (p.x > leftEdge && p.x < rightEdge) {
      p.x = p.x < GATE.x + GATE.w / 2 ? leftEdge : rightEdge;
      if (p.x === leftEdge) state.blockedPulse = 0.9;
    }
  }

  if (state.blockedPulse > 0) state.blockedPulse = Math.max(0, state.blockedPulse - dt);

  // Update chime rings
  for (let i = state.chimes.length - 1; i >= 0; i -= 1) {
    const c = state.chimes[i];
    c.r += dt * (reduced ? 180 : 120);
    c.alpha -= dt * 1.4;
    if (c.alpha <= 0) state.chimes.splice(i, 1);
  }

  // Victory check when player reaches the clock mechanism past the gate
  if (p.x > GATE.x + GATE.w && Math.hypot(p.x - CLOCK_GOAL.x, (p.y - 28) - CLOCK_GOAL.y) < 58) {
    state.won = true;
    state.winT = 0;
    const seconds = Math.max(1, Math.round(state.t));
    winStatsEl.textContent =
      'Süre: ' + seconds + ' sn · Bırakılan yankı: ' + state.echoCount + '. Saat kulesi yeniden çınlıyor.';
    winOverlay.hidden = false;
    updateHud(true);
    return;
  }

  updateHud(false);
}

function drawGear(cx, cy, rOuter, rInner, teeth, angle, fill, stroke, hubRadius) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  const step = (Math.PI * 2) / (teeth * 2);
  for (let i = 0; i < teeth * 2; i += 1) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = i * step;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, rInner * 0.72, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(242, 184, 75, 0.36)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  for (let s = 0; s < 4; s += 1) {
    const a = (s * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * hubRadius, Math.sin(a) * hubRadius);
    ctx.lineTo(Math.cos(a) * (rInner * 0.72), Math.sin(a) * (rInner * 0.72));
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, hubRadius, 0, Math.PI * 2);
  ctx.fillStyle = '#16141c';
  ctx.fill();
  ctx.strokeStyle = '#e8502c';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();
}

function drawCharacter(x, y, color, alpha, stride, ringProgress = null) {
  ctx.save();
  ctx.translate(x, y);

  if (ringProgress !== null) {
    ctx.strokeStyle = 'rgba(255, 217, 120, 0.25)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -28, 34, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffd978';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -28, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, ringProgress));
    ctx.stroke();
  }

  const halo = ctx.createRadialGradient(0, -20, 2, 0, -20, 44);
  halo.addColorStop(0, color);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.globalAlpha = alpha * 0.24;
  ctx.beginPath();
  ctx.arc(0, -20, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;

  const bob = isMotionReduced() ? 0 : Math.abs(Math.sin(stride)) * -3;
  const sway = isMotionReduced() ? 0 : Math.sin(stride) * 2.5;

  ctx.beginPath();
  ctx.arc(0, -48 + bob, 11, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-9, -35 + bob);
  ctx.lineTo(9, -35 + bob);
  ctx.lineTo(14 + sway, 0);
  ctx.lineTo(-14 + sway, 0);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawScene() {
  const reduced = isMotionReduced();
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#131624');
  bg.addColorStop(0.55, '#201820');
  bg.addColorStop(1, '#301c15');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Warm clock tower glow
  const glowX = CLOCK_GOAL.x - 10;
  const glowY = 232;
  const glowAlpha = state.won ? 0.68 : state.plateActive ? 0.52 : 0.36;
  const glow = ctx.createRadialGradient(glowX, glowY, 18, glowX, glowY, 410);
  glow.addColorStop(0, 'rgba(245, 166, 66, ' + glowAlpha + ')');
  glow.addColorStop(0.52, 'rgba(232, 80, 44, 0.16)');
  glow.addColorStop(1, 'rgba(19, 22, 36, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Arched wall niches (design prototype variant 1)
  ctx.save();
  ctx.fillStyle = 'rgba(26, 29, 43, 0.72)';
  ctx.strokeStyle = 'rgba(200, 141, 72, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(86, FLOOR_Y);
  ctx.lineTo(86, 200);
  ctx.arc(216, 200, 130, Math.PI, 0, false);
  ctx.lineTo(346, FLOOR_Y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(29, 24, 32, 0.62)';
  ctx.beginPath();
  ctx.moveTo(648, FLOOR_Y);
  ctx.lineTo(648, 178);
  ctx.arc(796, 178, 148, Math.PI, 0, false);
  ctx.lineTo(944, FLOOR_Y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Sunlit beam
  const beam = ctx.createLinearGradient(180, 0, 400, FLOOR_Y);
  beam.addColorStop(0, 'rgba(255, 213, 133, 0.24)');
  beam.addColorStop(1, 'rgba(255, 213, 133, 0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(118, 0);
  ctx.lineTo(298, 0);
  ctx.lineTo(445, FLOOR_Y);
  ctx.lineTo(74, FLOOR_Y);
  ctx.closePath();
  ctx.fill();

  // Dust motes (stopped on reduced motion)
  ctx.fillStyle = 'rgba(255, 232, 180, 0.36)';
  for (const m of DUST) {
    const dy = reduced ? 0 : Math.sin(state.decorT * 0.7 + m.phase) * 8;
    const dx = reduced ? 0 : Math.cos(state.decorT * 0.45 + m.phase) * 6;
    ctx.beginPath();
    ctx.arc(m.baseX + dx, m.baseY + dy, m.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Orbit rings behind grand clock
  ctx.save();
  ctx.strokeStyle = 'rgba(242, 184, 75, 0.2)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 10]);
  ctx.beginPath();
  ctx.arc(glowX, glowY, 198, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Interlocking brass gears
  const gearSpeed = reduced ? 0 : state.won ? 1.05 : state.plateActive ? 0.62 : 0.22;
  const gAngle = state.decorT * gearSpeed;
  drawGear(658, 178, 66, 55, 10, -gAngle * 1.45, '#2a2024', '#d88f3d', 20);
  drawGear(glowX, glowY, 134, 115, 18, gAngle, '#221b1e', '#f2b84b', 46);

  // Inner dial ring & hands
  ctx.save();
  ctx.strokeStyle = '#f2b84b';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(glowX, glowY, 76, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const hourAngle = state.won ? -Math.PI / 2 : -Math.PI / 2 + (reduced ? 0.45 : state.decorT * 0.35);
  const minuteAngle = state.won ? -Math.PI / 2 : -Math.PI / 2 + (reduced ? 1.8 : state.decorT * 1.25);

  ctx.strokeStyle = '#fff1d0';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(glowX, glowY);
  ctx.lineTo(glowX + Math.cos(hourAngle) * 58, glowY + Math.sin(hourAngle) * 58);
  ctx.stroke();

  ctx.strokeStyle = state.won ? '#ffe08a' : '#f05a32';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(glowX, glowY);
  ctx.lineTo(glowX + Math.cos(minuteAngle) * 70, glowY + Math.sin(minuteAngle) * 70);
  ctx.stroke();

  ctx.fillStyle = '#fff1d0';
  ctx.beginPath();
  ctx.arc(glowX, glowY, 8, 0, Math.PI * 2);
  ctx.fill();

  // Left stone balcony
  ctx.fillStyle = '#2c2429';
  ctx.strokeStyle = 'rgba(212, 147, 69, 0.55)';
  ctx.lineWidth = 2;
  ctx.fillRect(BALCONY.x, BALCONY.y, BALCONY.w, BALCONY.h);
  ctx.strokeRect(BALCONY.x, BALCONY.y, BALCONY.w, BALCONY.h);

  // Subtle floor and ceiling trim
  ctx.fillStyle = '#171419';
  ctx.fillRect(0, FLOOR_Y, W, H - FLOOR_Y);
  ctx.strokeStyle = 'rgba(228, 169, 80, 0.58)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, FLOOR_Y);
  ctx.lineTo(W, FLOOR_Y);
  ctx.stroke();

  // Room outer pillars
  ctx.fillStyle = '#121118';
  ctx.fillRect(0, 0, 26, H);
  ctx.fillRect(W - 26, 0, 26, H);

  // Overhead archway above gate
  ctx.fillStyle = '#261d22';
  ctx.fillRect(GATE.x - 10, 0, GATE.w + 20, FLOOR_Y - GATE.closedH);
  ctx.strokeStyle = 'rgba(216, 158, 76, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(GATE.x - 10, 0, GATE.w + 20, FLOOR_Y - GATE.closedH);

  // Floor cable connecting plate to gate (visual affordance)
  ctx.save();
  ctx.strokeStyle = state.plateActive ? '#f2b84b' : 'rgba(200, 134, 60, 0.35)';
  ctx.lineWidth = state.plateActive ? 3.5 : 2;
  ctx.setLineDash(state.plateActive ? [] : [8, 8]);
  ctx.beginPath();
  ctx.moveTo(PLATE.x + PLATE.w / 2, FLOOR_Y + 26);
  ctx.lineTo(GATE.x + GATE.w / 2, FLOOR_Y + 26);
  ctx.lineTo(GATE.x + GATE.w / 2, FLOOR_Y);
  ctx.stroke();
  ctx.restore();

  // Counterweight chain & sliding bronze gate
  const liftPx = state.gateProgress * 126;
  const gateTop = FLOOR_Y - GATE.closedH - liftPx;
  ctx.save();
  ctx.strokeStyle = state.plateActive ? '#f2b84b' : 'rgba(212, 156, 84, 0.72)';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(GATE.x + GATE.w / 2, 0);
  ctx.lineTo(GATE.x + GATE.w / 2, Math.max(0, gateTop));
  ctx.stroke();
  ctx.restore();

  const shakeX = !reduced && state.blockedPulse > 0 ? Math.sin(state.blockedPulse * 48) * 3 : 0;
  ctx.fillStyle = state.plateActive ? '#473026' : '#3a2822';
  ctx.strokeStyle = state.plateActive ? '#f2b84b' : '#f05a32';
  ctx.lineWidth = 2.6;
  ctx.fillRect(GATE.x + shakeX, gateTop, GATE.w, GATE.closedH);
  ctx.strokeRect(GATE.x + shakeX, gateTop, GATE.w, GATE.closedH);

  // Decorative vertical bar on gate
  ctx.strokeStyle = state.plateActive ? 'rgba(242,184,75,0.65)' : 'rgba(240,90,50,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(GATE.x + GATE.w / 2 + shakeX, gateTop + 14);
  ctx.lineTo(GATE.x + GATE.w / 2 + shakeX, gateTop + GATE.closedH - 14);
  ctx.stroke();

  if (state.blockedPulse > 0) {
    ctx.fillStyle = '#ffe0a3';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Plaka boş', GATE.x + GATE.w / 2, FLOOR_Y - GATE.closedH - 12);
  }

  // Brass pressure plate
  const plateTop = FLOOR_Y - (state.plateActive ? 3 : 10);
  if (state.plateActive) {
    const pg = ctx.createRadialGradient(PLATE.x + PLATE.w / 2, plateTop, 6, PLATE.x + PLATE.w / 2, plateTop, 68);
    pg.addColorStop(0, 'rgba(242, 184, 75, 0.45)');
    pg.addColorStop(1, 'rgba(242, 184, 75, 0)');
    ctx.fillStyle = pg;
    ctx.fillRect(PLATE.x - 28, plateTop - 48, PLATE.w + 56, 56);
  }
  ctx.fillStyle = state.plateActive ? '#ffe08a' : '#c8863c';
  ctx.fillRect(PLATE.x, plateTop, PLATE.w, 10);
  ctx.strokeStyle = '#fff0c2';
  ctx.lineWidth = 1;
  ctx.strokeRect(PLATE.x, plateTop, PLATE.w, 10);

  // Subtle Turkish marker under plate
  ctx.fillStyle = state.plateActive ? '#ffe08a' : 'rgba(242, 184, 75, 0.72)';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PLAKA', PLATE.x + PLATE.w / 2, FLOOR_Y + 46);

  // Clock goal pedestal (right side)
  const gx = CLOCK_GOAL.x;
  const gy = CLOCK_GOAL.y;
  const goalGlow = ctx.createRadialGradient(gx, gy, 4, gx, gy, 62);
  goalGlow.addColorStop(0, state.won ? 'rgba(255,244,210,0.85)' : state.plateActive ? 'rgba(242,184,75,0.52)' : 'rgba(240,90,50,0.28)');
  goalGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = goalGlow;
  ctx.beginPath();
  ctx.arc(gx, gy, 62, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2d2224';
  ctx.strokeStyle = '#f2b84b';
  ctx.lineWidth = 2.5;
  ctx.fillRect(gx - 22, gy + 18, 44, FLOOR_Y - (gy + 18));
  ctx.strokeRect(gx - 22, gy + 18, 44, FLOOR_Y - (gy + 18));

  ctx.fillStyle = '#1b171f';
  ctx.beginPath();
  ctx.arc(gx, gy, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = state.won ? '#fff6de' : '#f2b84b';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Mini clock hands inside goal altar
  ctx.strokeStyle = '#fff6de';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(gx, gy);
  ctx.lineTo(gx, gy - 17);
  ctx.moveTo(gx, gy);
  ctx.lineTo(
    gx + Math.cos(state.won ? -Math.PI / 2 : 0.4) * 14,
    gy + Math.sin(state.won ? -Math.PI / 2 : 0.4) * 14,
  );
  ctx.stroke();

  ctx.fillStyle = '#f2b84b';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText('SAAT', gx, FLOOR_Y + 46);

  // Subtle ribbon linking 3s trailing echo to player
  const midEcho = sampleHistory(state.t - ECHO_DELAY * 0.5);
  const trailingEcho = sampleHistory(state.t - ECHO_DELAY);
  if (trailingEcho && !state.won) {
    ctx.save();
    ctx.strokeStyle = 'rgba(242, 184, 75, 0.34)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    ctx.moveTo(trailingEcho.x, trailingEcho.y - 24);
    if (midEcho) {
      ctx.quadraticCurveTo(midEcho.x, midEcho.y - 40, state.player.x, state.player.y - 24);
    } else {
      ctx.lineTo(state.player.x, state.player.y - 24);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Chime ripples
  for (const c of state.chimes) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 217, 120, ' + Math.max(0, c.alpha) + ')';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Decorative mid echo (visual trail only — does not press plate)
  if (midEcho && !state.won) {
    drawCharacter(midEcho.x, midEcho.y, '#f05a32', 0.32, midEcho.stride);
  }

  // True 3-second delayed trailing echo (activates plate!)
  if (trailingEcho) {
    drawCharacter(trailingEcho.x, trailingEcho.y, '#f2b84b', 0.84, trailingEcho.stride);
  }

  // Space-anchored echo (activates plate!)
  if (state.anchor && state.anchor.remaining > 0) {
    drawCharacter(
      state.anchor.x,
      state.anchor.y,
      '#ffd978',
      0.92,
      state.anchor.stride,
      state.anchor.remaining / state.anchor.total,
    );
  }

  // Player silhouette
  drawCharacter(state.player.x, state.player.y, '#fff5dc', 1, state.player.stride);
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
    e.preventDefault();
  }
  if (k === 'r') {
    resetGame();
    return;
  }
  if (k === ' ' && !e.repeat) {
    triggerEcho();
    return;
  }
  keys.add(k);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
});

window.addEventListener('blur', () => {
  keys.clear();
  touchHeld.left = false;
  touchHeld.right = false;
  btnLeft.classList.remove('active');
  btnRight.classList.remove('active');
});

function bindHoldButton(btn, key) {
  const start = (e) => {
    e.preventDefault();
    touchHeld[key] = true;
    btn.classList.add('active');
  };
  const stop = (e) => {
    if (e) e.preventDefault();
    touchHeld[key] = false;
    btn.classList.remove('active');
  };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('pointerleave', stop);
}

bindHoldButton(btnLeft, 'left');
bindHoldButton(btnRight, 'right');

btnEcho.addEventListener('click', (e) => {
  e.preventDefault();
  triggerEcho();
});
miniEcho.addEventListener('click', () => {
  triggerEcho();
});

btnReset.addEventListener('click', (e) => {
  e.preventDefault();
  resetGame();
});
miniReset.addEventListener('click', () => {
  resetGame();
});
playAgainBtn.addEventListener('click', () => {
  resetGame();
});

resetGame();

let last = performance.now();
let accumulator = 0;

function frame(now) {
  const elapsed = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  accumulator += elapsed;
  while (accumulator >= FIXED_DT) {
    stepPhysics(FIXED_DT);
    accumulator -= FIXED_DT;
  }
  drawScene();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
`;

  return {
    'index.html': indexHtml,
    'style.css': styleCss,
    'game.js': gameJs,
  };
}
