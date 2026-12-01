// ================================================================
//  FIVE IN A ROW — PewPlay
//  @bg #2a1e14
//  @accent #e0a95a
//  @files art.js
//  Gomoku su goban 15×15: cinque pietre in fila (o più) vincono.
//  Computer a tre livelli o due giocatori sullo stesso schermo.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store } = PP;
  const A = PP.art;

  const GAME_ID = 'five-in-a-row';
  const N = 15;
  const OPP = [
    { label: 'Easy', desc: 'A relaxed computer' },
    { label: 'Normal', desc: 'Blocks your threats' },
    { label: 'Hard', desc: 'Attacks and defends' },
    { label: '2 players', desc: 'Take turns on one device' },
  ];
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

  let opp = 1;
  let board, turn, moves, winner, winLine, thinking, humanColor, hoverCell, placeT;
  let geo = {}, btns = {};

  function start() {
    board = Array.from({ length: N }, () => new Array(N).fill(0));
    moves = []; winner = 0; winLine = null; thinking = 0; placeT = 0;
    // a ogni partita contro il computer si alternano i colori
    const g = store.get('played', 0);
    humanColor = opp === 3 ? 1 : (g % 2 === 0 ? 1 : 2);
    turn = 1;
    store.set('played', g + 1);
    if (opp !== 3 && humanColor === 2) thinking = 0.5;
  }
  const isCpu = () => opp !== 3 && turn !== humanColor;

  function place(x, y) {
    board[y][x] = turn;
    moves.push([x, y, turn]);
    placeT = 0;
    sfx.tone(turn === 1 ? 210 : 260, 0.05, 'sine', 0.12, 150);
    sfx.noise(0.04, 0.08, 3500);
    const line = fiveAt(x, y);
    if (line) return end(turn, line);
    if (moves.length === N * N) return end(-1, null);
    turn = 3 - turn;
    if (isCpu()) thinking = 0.45;
  }
  function fiveAt(x, y) {
    const c = board[y][x];
    for (const [dx, dy] of DIRS) {
      const cells = [[x, y]];
      for (const s of [1, -1]) { let i = 1; while (true) { const nx = x + dx * i * s, ny = y + dy * i * s; if (nx < 0 || ny < 0 || nx >= N || ny >= N || board[ny][nx] !== c) break; cells.push([nx, ny]); i++; } }
      if (cells.length >= 5) return cells;
    }
    return null;
  }
  function end(w, line) {
    winner = w; winLine = line;
    const humanWon = opp === 3 ? w > 0 : w === humanColor;
    const st = store.get('stats', { w: 0, l: 0, d: 0 });
    if (opp !== 3) { if (w === -1) st.d++; else if (humanWon) st.w++; else st.l++; store.set('stats', st); }
    if (humanWon) { sfx.win(); const [cx, cy] = line[2]; const p = cellXY(cx, cy); PP.burst(p.x, p.y, ['#e0a95a', '#fff', '#ffd27a'], 60, 380, 4, 1.3, 200); }
    else sfx.lose();
    PP.game.overDelay = 1400;
    const name = w === 1 ? 'Black' : 'White';
    PP.result({
      title: w === -1 ? 'Board full — draw' : opp === 3 ? `${name} wins!` : humanWon ? 'You win!' : 'The computer wins',
      score: Math.ceil(moves.length / 2), label: 'moves', record: false,
      stats: opp === 3 ? [] : [{ label: 'Wins', value: st.w }, { label: 'Losses', value: st.l }],
    });
  }
  function undo() {
    if (winner || !moves.length) return;
    const back = opp === 3 ? 1 : (turn === humanColor ? 2 : 1);
    for (let k = 0; k < back && moves.length; k++) { const [x, y] = moves.pop(); board[y][x] = 0; }
    turn = moves.length % 2 === 0 ? 1 : 2;
    if (isCpu()) thinking = 0.5;
    sfx.tone(420, 0.08, 'sine', 0.08, 300);
  }

  // ── COMPUTER ────────────────────────────────────
  // valuta una linea: quante pietre di fila e quante estremità libere
  function lineScore(x, y, c) {
    let total = 0;
    for (const [dx, dy] of DIRS) {
      let count = 1, open = 0;
      for (const s of [1, -1]) {
        let i = 1;
        while (true) { const nx = x + dx * i * s, ny = y + dy * i * s; if (nx < 0 || ny < 0 || nx >= N || ny >= N) break; if (board[ny][nx] === c) { count++; i++; } else { if (board[ny][nx] === 0) open++; break; } }
      }
      if (count >= 5) total += 1e7;
      else if (count === 4) total += open === 2 ? 1e6 : open === 1 ? 6e4 : 0;
      else if (count === 3) total += open === 2 ? 5e4 : open === 1 ? 1500 : 0;
      else if (count === 2) total += open === 2 ? 900 : open === 1 ? 120 : 0;
      else total += open * 12;
    }
    return total;
  }
  function cpuMove() {
    if (!moves.length) return place(7, 7);
    const me = turn, you = 3 - turn;
    const cand = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (board[y][x]) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < N && ny < N && board[ny][nx]) { near = true; break; } }
      if (!near) continue;
      const atk = lineScore(x, y, me), def = lineScore(x, y, you);
      const w = opp === 0 ? [1, 0.55] : opp === 1 ? [1, 0.95] : [1.15, 1];
      let s = atk * w[0] + def * w[1] + (7 - Math.max(Math.abs(x - 7), Math.abs(y - 7)));
      if (opp === 0) s *= 0.6 + Math.random() * 0.8;
      cand.push({ x, y, s });
    }
    cand.sort((a, b) => b.s - a.s);
    let pick = cand[0];
    if (opp === 0 && cand.length > 3 && Math.random() < 0.25 && cand[0].s < 1e6) pick = cand[1 + Math.floor(Math.random() * 2)];
    place(pick.x, pick.y);
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 58;
    const side = W / H > 1.45;
    const size = side ? Math.min(W - 260, H - top - 12, 780) : Math.min(W - 20, H - top - 70, 780);
    const x0 = (W - size) / 2, y0 = side ? top + (H - top - 12 - size) / 2 : top + Math.max(0, (H - top - 60 - size) / 2);
    const pad = size * 0.05, cell = (size - pad * 2) / (N - 1);
    geo = { W, H, size, x0, y0, pad, cell, side, by: y0 + size + 12 };
  }
  const cellXY = (x, y) => ({ x: geo.x0 + geo.pad + x * geo.cell, y: geo.y0 + geo.pad + y * geo.cell });

  function stone(ctx, x, y, r, c, alpha = 1) {
    ctx.save(); ctx.globalAlpha = alpha;
    A.shadow(ctx, x + r * 0.15, y + r * 0.25, r * 1.05, r * 0.95, 0.4 * alpha);
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    if (c === 1) { g.addColorStop(0, '#5d5d63'); g.addColorStop(0.5, '#1c1c21'); g.addColorStop(1, '#050507'); }
    else { g.addColorStop(0, '#ffffff'); g.addColorStop(0.6, '#ecebe6'); g.addColorStop(1, '#b9b6ad'); }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    // riflesso morbido
    const s = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, 0, x - r * 0.38, y - r * 0.42, r * 0.55);
    s.addColorStop(0, c === 1 ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.9)'); s.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function draw(ctx, W, H) {
    layout();
    // tavolo scuro sotto il goban
    A.fillTex(ctx, 'wood', { color: '#3b2a1c', rings: 6, seed: 8 }, 0, 0, W, H);
    A.vignette(ctx, W, H, 0.6);
    const { x0, y0, size, pad, cell } = geo;
    // goban: legno chiaro con bordo spesso
    A.drop(ctx, 30, 14, 0.55, () => { ctx.fillStyle = '#d7a860'; ctx.fillRect(x0, y0, size, size); });
    A.fillTex(ctx, 'wood', { color: '#ddb06a', dark: '#b9843f', rings: 5, seed: 21 }, x0, y0, size, size);
    const lg = ctx.createLinearGradient(x0, y0, x0 + size, y0 + size);
    lg.addColorStop(0, 'rgba(255,240,210,.25)'); lg.addColorStop(1, 'rgba(60,30,0,.2)');
    ctx.fillStyle = lg; ctx.fillRect(x0, y0, size, size);
    ctx.strokeStyle = 'rgba(70,40,10,.5)'; ctx.lineWidth = 2; ctx.strokeRect(x0 + 1, y0 + 1, size - 2, size - 2);
    // griglia a inchiostro
    ctx.strokeStyle = 'rgba(40,22,6,.78)'; ctx.lineWidth = Math.max(1, cell * 0.035);
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      ctx.moveTo(x0 + pad, y0 + pad + i * cell); ctx.lineTo(x0 + pad + (N - 1) * cell, y0 + pad + i * cell);
      ctx.moveTo(x0 + pad + i * cell, y0 + pad); ctx.lineTo(x0 + pad + i * cell, y0 + pad + (N - 1) * cell);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(40,22,6,.85)';
    for (const [x, y] of [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]]) { const p = cellXY(x, y); ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.11, 0, Math.PI * 2); ctx.fill(); }
    if (!board) return;
    const r = cell * 0.46;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (board[y][x]) { const p = cellXY(x, y); stone(ctx, p.x, p.y, r, board[y][x]); }
    // ultima mossa
    if (moves.length) {
      const [lx, ly, lc] = moves[moves.length - 1], p = cellXY(lx, ly);
      const k = Math.min(1, placeT * 6);
      ctx.strokeStyle = lc === 1 ? 'rgba(255,255,255,.8)' : 'rgba(0,0,0,.6)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * (0.42 + (1 - k) * 0.6), 0, Math.PI * 2); ctx.stroke();
    }
    // fila vincente
    if (winLine) {
      const pts = winLine.map(([x, y]) => cellXY(x, y)).sort((a, b) => a.x - b.x || a.y - b.y);
      ctx.save(); ctx.strokeStyle = `rgba(255,80,60,${0.6 + 0.3 * Math.sin(PP.time * 6)})`; ctx.lineWidth = r * 0.35; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y); ctx.stroke(); ctx.restore();
    }
    // anteprima
    if (hoverCell && !winner && !isCpu() && PP.state === 'playing' && !board[hoverCell[1]][hoverCell[0]]) { const p = cellXY(...hoverCell); stone(ctx, p.x, p.y, r, turn, 0.45); }
    PP.drawFx();
    // intestazione
    const who = opp === 3 ? `${turn === 1 ? 'Black' : 'White'} to move` : isCpu() ? 'Computer is thinking…' : 'Your move';
    stone(ctx, 26, 30, 11, turn);
    PP.text(winner ? 'Game over' : who, 46, 24, 16, '#fff', 'left', 800);
    PP.text(`${opp === 3 ? '2 players' : `vs ${OPP[opp].label} · you are ${humanColor === 1 ? 'black' : 'white'}`} · move ${moves.length}`, 46, 43, 11.5, 'rgba(255,255,255,.7)', 'left', 650);
    btns.undo = A.button(ctx, geo.side ? x0 + size + (W - x0 - size) / 2 - 50 : W / 2 - 50, geo.side ? H / 2 - 19 : Math.min(H - 50, geo.by), 100, 38, 'Undo', { disabled: !moves.length || !!winner || isCpu() });
    A.grain(ctx, W, H, 0.04);
  }

  // ── INPUT ───────────────────────────────────────
  function cellAt(p) {
    const x = Math.round((p.x - geo.x0 - geo.pad) / geo.cell), y = Math.round((p.y - geo.y0 - geo.pad) / geo.cell);
    if (x < 0 || y < 0 || x >= N || y >= N) return null;
    const q = cellXY(x, y);
    return Math.hypot(q.x - p.x, q.y - p.y) < geo.cell * 0.7 ? [x, y] : null;
  }
  function pointerDown(p) {
    if (!board) return;
    if (A.hit(p, btns.undo)) return undo();
    if (winner || isCpu()) return;
    const c = cellAt(p);
    if (!c) return;
    if (board[c[1]][c[0]]) { sfx.tone(160, 0.05, 'square', 0.04); return; }
    place(c[0], c[1]);
  }
  function pointerMove(p) { if (board) hoverCell = cellAt(p); }
  // tastiera: cursore con le frecce
  let cursor = [7, 7];
  function keyDown(code) {
    if (!board) return;
    if (code === 'KeyZ') return undo();
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[code];
    if (d) { cursor = [clamp(cursor[0] + d[0], 0, N - 1), clamp(cursor[1] + d[1], 0, N - 1)]; hoverCell = cursor.slice(); return; }
    if ((code === 'Enter' || code === 'Space') && !winner && !isCpu() && !board[cursor[1]][cursor[0]]) place(cursor[0], cursor[1]);
  }
  function update(dt) {
    placeT += dt;
    if (board && !winner && isCpu()) { thinking -= dt; if (thinking <= 0) cpuMove(); }
  }

  function demo(n) {
    start();
    const seq = { 1: [[7, 7], [8, 8], [8, 7], [6, 7], [9, 7], [10, 7], [7, 8], [7, 6], [6, 9], [8, 6]], 2: [[7, 7], [8, 7], [7, 8], [8, 8], [7, 6], [8, 6], [6, 7], [9, 9], [7, 5], [7, 9], [8, 4]], 3: [[7, 7], [6, 6], [8, 6], [6, 8]] }[n] || [];
    for (const [x, y] of seq) { if (winner) break; board[y][x] = turn; moves.push([x, y, turn]); turn = 3 - turn; }
    humanColor = turn; thinking = 99; placeT = 1;
  }

  function icon(c, S) {
    A.fillTex(c, 'wood', { color: '#ddb06a', dark: '#b9843f', rings: 5, seed: 21 }, 0, 0, S, S);
    const cell = S / 6;
    c.strokeStyle = 'rgba(40,22,6,.7)'; c.lineWidth = S * 0.008;
    c.beginPath(); for (let i = 0; i < 7; i++) { c.moveTo(0, i * cell); c.lineTo(S, i * cell); c.moveTo(i * cell, 0); c.lineTo(i * cell, S); } c.stroke();
    for (let k = 0; k < 5; k++) stone(c, cell * (1 + k), cell * (1 + k), cell * 0.46, 1);
    for (const [x, y] of [[2, 1], [3, 2], [4, 1], [1, 4], [5, 3]]) stone(c, x * cell, y * cell, cell * 0.46, 2);
    c.strokeStyle = 'rgba(255,80,60,.85)'; c.lineWidth = cell * 0.16; c.lineCap = 'round'; c.beginPath(); c.moveTo(cell, cell); c.lineTo(cell * 5, cell * 5); c.stroke();
  }

  PP.run({
    id: GAME_ID,
    title: 'Five in a Row',
    intro: 'Place stones in turn on a 15×15 board.\nThe first to line up five in a row — across, down or diagonally — wins.',
    stats: () => { const st = store.get('stats', { w: 0, l: 0, d: 0 }); return [{ label: 'Wins', value: st.w, hi: true }, { label: 'Losses', value: st.l }, { label: 'Draws', value: st.d }]; },
    choices: () => [{ label: 'Opponent', style: 'cards', value: opp, options: OPP, onChange: i => { opp = i; store.set('opp', i); } }],
    pauseText: () => `Move ${moves.length}`,
    init() { opp = store.get('opp', 1); },
    start, update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
})();
