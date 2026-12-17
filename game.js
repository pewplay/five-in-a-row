/* Five in a Row by PewPlay — original PewPlay game, revised.
   Rules and computer kept from the original: 15x15 wooden board,
   black moves first, five or more stones in a row (across, down or
   diagonally) wins, a full board is a draw. The computer scores every
   candidate point by the lines it makes and the lines it blocks
   (Easy defends weakly and sometimes wanders, Normal blocks, Hard
   attacks a little more than it defends). Against the computer you
   alternate colours from game to game, as before, unless you pick a
   side. Shell rebuilt on the common PewPlay UI: vs Computer
   (Easy/Normal/Hard), 2 players on one device and Online (common
   lobby, host arbitrates). Zero-bar HUD in the game's own colours
   (kaya wood, paper, vermilion): mode top-left, big stone-count
   scoreboard top-centre, red fullscreen + pause/sound top-right
   (also in the menu), mini ping bottom-left (online only, ping/pong
   probes older clients simply ignore). Five in a Row is turn-based,
   so there is no pewplay-net.js / latency rule 4a: the board is
   public, the guest sends only the point it wants to play and the
   host validates turn and point, then broadcasts the moves. */
(function () {
  'use strict';
  var GAME_ID = 'five-in-a-row';
  var N = 15;
  var LEVELS = ['Easy', 'Normal', 'Hard'];
  var MARKS = ['', '●', '○'];        // shape per colour, besides the stone
  var DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  /* old save keys/formats kept: five-in-a-row:opp (0 Easy, 1 Normal,
     2 Hard, 3 = 2 players), :played, :stats ({w,l,d} vs Computer),
     :muted (JSON). New: :color (0 alternate, 1 black, 2 white). */
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2000;
    var g = ac.createGain(); g.gain.value = vol || 0.05;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sStone(c) { tone(c === 1 ? 210 : 260, 0.05, 'sine', 0.12, 150); noise(0.04, 0.08, 3500); }
  function sBad() { tone(170, 0.08, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), overlayEl = $('overlay');
  var hudModeEl = $('hud-mode'), hudModeName = $('hud-mode-name'), scoreEl = $('scoreboard');
  var sbNameB = $('sb-name-b'), sbNameW = $('sb-name-w'), sbCountB = $('sb-count-b'), sbCountW = $('sb-count-w');
  var pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var resultEl = $('result'), hintEl = $('hint'), recordEl = $('record'), boardEl = $('board');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score'), hudLeft = $('hud-left');
  var undoBtn = $('btn-undo'), hintBtn = $('btn-hint');

  /* ---------- state ---------- */
  var mode = 'cpu';                 // cpu | duo | online
  var opp0 = store('opp');
  var level = clamp(opp0 === null || opp0 > 2 ? 1 : opp0, 0, 2);
  var colorChoice = clamp(store('color') === null ? 0 : store('color'), 0, 2);
  var humanColor = 1;               // vs Computer
  var playing = false, paused = false, panelOpen = false, counted = false;
  var hintPoint = null, cpuToken = 0;
  var room = null, mySlot = 0, blackSlot = 0;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var timers = [];
  var pingRtt = null, pingTimer = 0;
  function showHud(on) {
    hudModeEl.classList.toggle('hidden', !on);
    scoreEl.classList.toggle('hidden', !on);
    if (!on) { pingRtt = null; updatePing(); }
  }
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingReceive(m) {
    if (!m) return false;
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.k === 'pong') {
      if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
      return true;
    }
    return false;
  }
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }

  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)

  function myColor() {
    if (mode === 'cpu') return humanColor;
    if (mode === 'online') return mySlot === blackSlot ? 1 : 2;
    return 0;
  }
  function nameOf(c) {
    if (mode === 'duo') return c === 1 ? 'Black' : 'White';
    return c === myColor() ? 'You' : mode === 'cpu' ? 'Computer' : 'Rival';
  }
  function isYou(c) { return mode !== 'duo' && c === myColor(); }
  function verb(c, third, second) { return isYou(c) ? second : third; }
  function coord(x, y) { return 'ABCDEFGHIJKLMNO'[x] + (N - y); }

  function emptyBoard() {
    var a = [];
    for (var y = 0; y < N; y++) { a.push([]); for (var x = 0; x < N; x++) a[y].push(0); }
    return a;
  }
  function resetGame() {
    S = {
      board: emptyBoard(), moves: [], turn: 1,
      phase: 'play', winner: 0, winLine: null, last: null
    };
  }
  function view() {
    if (mode === 'online' && mySlot === 1) return G;
    return S;
  }
  function viewBoard(v) {
    if (v.board) return v.board;
    var b = emptyBoard();
    (v.moves || []).forEach(function (m) { b[m[1]][m[0]] = m[2]; });
    return b;
  }
  function myTurn() {
    var v = view();
    if (!playing || !v || v.phase !== 'play' || panelOpen || localLock) return false;
    if (mode === 'duo') return true;
    return v.turn === myColor();
  }

  /* ---------- rules (original) ---------- */
  function fiveAt(board, x, y) {
    var c = board[y][x];
    for (var d = 0; d < DIRS.length; d++) {
      var dx = DIRS[d][0], dy = DIRS[d][1], cells = [[x, y]];
      for (var s = -1; s <= 1; s += 2) {
        var i = 1;
        while (true) {
          var nx = x + dx * i * s, ny = y + dy * i * s;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N || board[ny][nx] !== c) break;
          cells.push([nx, ny]); i++;
        }
      }
      if (cells.length >= 5) return cells;
    }
    return null;
  }
  function applyMove(c, x, y) {
    if (!S || S.phase !== 'play' || S.turn !== c) return false;
    if (typeof x !== 'number' || typeof y !== 'number' ||
        x < 0 || y < 0 || x >= N || y >= N || S.board[y][x]) return false;
    S.board[y][x] = c;
    S.moves.push([x, y, c]);
    S.last = { x: x, y: y, c: c };
    hintPoint = null;
    sStone(c);
    var line = fiveAt(S.board, x, y);
    if (line || S.moves.length === N * N) {
      S.phase = 'end';
      S.winner = line ? c : -1;
      S.winLine = line;
      if (mode === 'cpu' && !counted) {
        counted = true;
        var st = store('stats') || { w: 0, l: 0, d: 0 };
        if (S.winner === -1) st.d++;
        else if (S.winner === humanColor) st.w++;
        else st.l++;
        store('stats', st); updateRecord();
      }
      if (mode === 'online') broadcast();
      render();
      after(reduced ? 0.4 : 1.0, gameOverPanel);
      return true;
    }
    S.turn = 3 - c;
    if (mode === 'online') broadcast();
    render();
    if (mode === 'cpu') maybeCpu();
    return true;
  }
  function undo() {
    if (mode === 'online' || !S || S.phase !== 'play' || !S.moves.length) return;
    var back;
    if (mode === 'duo') back = 1;
    else {
      if (S.turn !== humanColor) return;               // computer is thinking
      if (S.moves.length <= (humanColor === 2 ? 1 : 0)) return;
      back = 2;
    }
    cpuToken++;
    for (var k = 0; k < back && S.moves.length; k++) {
      var m = S.moves.pop(); S.board[m[1]][m[0]] = 0;
    }
    S.turn = S.moves.length % 2 === 0 ? 1 : 2;
    S.last = S.moves.length
      ? { x: S.moves[S.moves.length - 1][0], y: S.moves[S.moves.length - 1][1], c: S.moves[S.moves.length - 1][2] }
      : null;
    hintPoint = null;
    tone(420, 0.08, 'sine', 0.08, 300);
    render();
    resultEl.textContent = 'Undone. ' + nameOf(S.turn) + verb(S.turn, ' plays', ' play') + ' next.';
  }

  /* ---------- computer player (original logic) ----------
     Score a point by the lines it would make for a colour: five,
     open/closed four, open/closed three, two, single. Easy defends
     at 0.55, Normal at 0.95, Hard attacks at 1.15; Easy also jitters
     its scores and sometimes picks a runner-up point. */
  function lineScore(board, x, y, c) {
    var total = 0;
    for (var d = 0; d < DIRS.length; d++) {
      var dx = DIRS[d][0], dy = DIRS[d][1], count = 1, open = 0;
      for (var s = -1; s <= 1; s += 2) {
        var i = 1;
        while (true) {
          var nx = x + dx * i * s, ny = y + dy * i * s;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) break;
          if (board[ny][nx] === c) { count++; i++; }
          else { if (board[ny][nx] === 0) open++; break; }
        }
      }
      if (count >= 5) total += 1e7;
      else if (count === 4) total += open === 2 ? 1e6 : open === 1 ? 6e4 : 0;
      else if (count === 3) total += open === 2 ? 5e4 : open === 1 ? 1500 : 0;
      else if (count === 2) total += open === 2 ? 900 : open === 1 ? 120 : 0;
      else total += open * 12;
    }
    return total;
  }
  function candidates(board, moves) {
    if (!moves.length) return [{ x: 7, y: 7, atk: 0, def: 0 }];
    var out = [];
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      if (board[y][x]) continue;
      var near = false;
      for (var dy = -2; dy <= 2 && !near; dy++) for (var dx = -2; dx <= 2; dx++) {
        var nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < N && ny < N && board[ny][nx]) { near = true; break; }
      }
      if (near) out.push({ x: x, y: y });
    }
    return out;
  }
  function pickPoint(board, moves, c, lvl) {
    var cand = candidates(board, moves), you = 3 - c;
    cand.forEach(function (p) {
      p.atk = lineScore(board, p.x, p.y, c);
      p.def = lineScore(board, p.x, p.y, you);
      var w = lvl === 0 ? [1, 0.55] : lvl === 1 ? [1, 0.95] : [1.15, 1];
      p.s = p.atk * w[0] + p.def * w[1] + (7 - Math.max(Math.abs(p.x - 7), Math.abs(p.y - 7)));
      if (lvl === 0) p.s *= 0.6 + Math.random() * 0.8;
    });
    cand.sort(function (a, b) { return b.s - a.s; });
    var pick = cand[0];
    if (lvl === 0 && cand.length > 3 && Math.random() < 0.25 && cand[0].s < 1e6) {
      pick = cand[1 + Math.floor(Math.random() * 2)];
    }
    return pick;
  }
  function maybeCpu() {
    if (mode !== 'cpu' || !playing || !S || S.phase !== 'play' || S.turn === humanColor) return;
    var token = ++cpuToken;
    after(reduced ? 0.25 : 0.45, function () {
      if (token !== cpuToken || mode !== 'cpu' || !playing || !S ||
          S.phase !== 'play' || S.turn === humanColor) return;
      var p = pickPoint(S.board, S.moves, S.turn, level);
      applyMove(S.turn, p.x, p.y);
    });
  }

  /* ---------- text ---------- */
  function lastText() {
    var v = view(); if (!v) return '';
    if (!v.last) {
      return MARKS[v.turn] + ' ' + nameOf(v.turn) + verb(v.turn, ' plays', ' play') + ' the first stone.';
    }
    var L = v.last;
    var s = MARKS[L.c] + ' ' + nameOf(L.c) + verb(L.c, ' plays', ' play') + ' ' + coord(L.x, L.y) + '.';
    if (v.phase === 'end') {
      s += v.winner === -1 ? ' Board full — a draw.'
        : ' Five in a row — ' + nameOf(v.winner) + verb(v.winner, ' wins!', ' win!');
    } else {
      s += ' ' + MARKS[v.turn] + ' ' + nameOf(v.turn) + ' to play.';
    }
    return s;
  }

  /* ---------- rendering (DOM board: every point is a real button) ---------- */
  function render() {
    var v = view(); if (!v) return;
    var board = viewBoard(v);
    var focusKey = null;
    if (boardEl.contains(document.activeElement) && document.activeElement.dataset) {
      focusKey = document.activeElement.dataset.k || null;
    }
    boardEl.innerHTML = '';
    boardEl.className = 'turn' + v.turn;
    var grid = document.createElement('div');
    grid.id = 'grid'; grid.setAttribute('aria-hidden', 'true');
    boardEl.appendChild(grid);
    [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]].forEach(function (h) {
      var dot = document.createElement('div');
      dot.className = 'hoshi'; dot.setAttribute('aria-hidden', 'true');
      dot.style.left = ((h[0] + 0.5) * 100 / N) + '%';
      dot.style.top = ((h[1] + 0.5) * 100 / N) + '%';
      boardEl.appendChild(dot);
    });
    for (var ci = 0; ci < N; ci++) {
      var ct = document.createElement('span');
      ct.className = 'coord coord-top'; ct.setAttribute('aria-hidden', 'true');
      ct.textContent = 'ABCDEFGHIJKLMNO'[ci];
      ct.style.left = ((ci + 0.5) * 100 / N) + '%';
      boardEl.appendChild(ct);
      var cl = document.createElement('span');
      cl.className = 'coord coord-left'; cl.setAttribute('aria-hidden', 'true');
      cl.textContent = String(N - ci);
      cl.style.top = ((ci + 0.5) * 100 / N) + '%';
      boardEl.appendChild(cl);
    }
    var winSet = {};
    (v.winLine || []).forEach(function (c) { winSet[c[0] + '-' + c[1]] = true; });
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      (function (x, y) {
        var c = board[y][x];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.k = x + '-' + y; btn.dataset.x = x; btn.dataset.y = y;
        var isLast = v.last && v.last.x === x && v.last.y === y;
        var isHint = hintPoint && hintPoint.x === x && hintPoint.y === y;
        btn.className = 'point' + (c ? ' p' + c : ' free') +
          (isLast ? ' last' + (reduced ? '' : ' fresh') : '') +
          (winSet[x + '-' + y] ? ' win' : '') + (isHint ? ' hinting' : '');
        btn.style.left = ((x + 0.5) * 100 / N) + '%';
        btn.style.top = ((y + 0.5) * 100 / N) + '%';
        btn.innerHTML = '<span class="stone"></span>';
        btn.setAttribute('aria-label', c
          ? (c === 1 ? 'Black' : 'White') + ' stone at ' + coord(x, y)
          : 'Place a stone at ' + coord(x, y));
        if (c) btn.setAttribute('aria-disabled', 'true');
        btn.addEventListener('click', function (ev) {
          if (ev.detail > 0) ev.currentTarget.blur();
          humanMove(x, y);
        });
        boardEl.appendChild(btn);
      })(x, y);
    }
    if (focusKey) {
      var again = boardEl.querySelector('[data-k="' + focusKey + '"]');
      if (again) again.focus({ preventScroll: true });
    }
    var blacks = 0, whites = 0;
    v.moves.forEach(function (m) { if (m[2] === 1) blacks++; else whites++; });
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer · ' + LEVELS[level]
      : mode === 'duo' ? '2 players' : 'Online';
    sbNameB.textContent = nameOf(1) + ' ●';
    sbNameW.textContent = nameOf(2) + ' ○';
    sbCountB.textContent = blacks;
    sbCountW.textContent = whites;
    scoreEl.classList.toggle('turn-black', v.phase === 'play' && v.turn === 1);
    scoreEl.classList.toggle('turn-white', v.phase === 'play' && v.turn === 2);
    hudTurn.textContent = v.phase !== 'play' ? 'Game over'
      : MARKS[v.turn] + ' ' + nameOf(v.turn) + (myTurn() && mode !== 'duo' ? ' — your turn' : ' to play');
    hudScore.textContent = '● ' + blacks + ' · ○ ' + whites + ' stones';
    hudLeft.textContent = 'Move ' + (v.moves.length + (v.phase === 'play' ? 1 : 0)) +
      (mode === 'cpu' ? ' · ' + LEVELS[level] + ' · you are ' + (humanColor === 1 ? 'black' : 'white')
        : mode === 'online' ? ' · you are ' + (myColor() === 1 ? 'black' : 'white') : '');
    hintEl.textContent = v.phase !== 'play' ? ''
      : myTurn() ? 'Tap an empty point. Five in a row wins.'
      : mode === 'cpu' ? 'Computer is thinking…'
      : 'Waiting for your rival…';
    resultEl.textContent = lastText();
    undoBtn.disabled = mode === 'online' || !S || S.phase !== 'play' || !S.moves.length ||
      (mode === 'cpu' && (S.turn !== humanColor || S.moves.length <= (humanColor === 2 ? 1 : 0)));
    hintBtn.disabled = !myTurn();
  }

  /* ---------- human input ---------- */
  function humanMove(x, y) {
    var v = view(); if (!v || v.phase !== 'play') return;
    if (viewBoard(v)[y][x]) {
      resultEl.textContent = coord(x, y) + ' is taken — pick an empty point.';
      sBad(); return;
    }
    if (!myTurn()) {
      resultEl.textContent = mode === 'cpu' ? 'Wait for the Computer to play.' : 'Wait for your rival to play.';
      sBad(); return;
    }
    if (mode === 'online' && mySlot === 1) {
      localLock = true; hintPoint = null; render();
      var m = { k: 'move', x: x, y: y };
      if (!room.sendDirect(m, { reliable: true })) room.send('move', m);
      return;
    }
    applyMove(mode === 'duo' ? S.turn : myColor(), x, y);
  }
  undoBtn.addEventListener('click', function (ev) { ev.currentTarget.blur(); undo(); });
  hintBtn.addEventListener('click', function (ev) {
    ev.currentTarget.blur();
    var v = view();
    if (!v || v.phase !== 'play' || !myTurn()) return;
    var p = pickPoint(viewBoard(v), v.moves, v.turn, 2);
    hintPoint = { x: p.x, y: p.y };
    sClick(); render();
    resultEl.textContent = 'Hint: play ' + coord(p.x, p.y) +
      (p.atk >= 1e7 ? ' — it completes five in a row.'
        : p.def >= 1e7 ? ' — it blocks a four before it becomes five.'
        : p.atk >= 1e6 ? ' — an open four cannot be stopped.'
        : p.def >= 1e6 ? ' — it answers an open three.'
        : p.atk >= 5e4 ? ' — an open three forces an answer.'
        : p.def >= 5e4 ? ' — it blocks an open three.'
        : ' — it builds the strongest line.');
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (e.key === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if ((e.key === 'z' || e.key === 'Z') && playing && !panelOpen) { undo(); return; }
    if (!/^Arrow/.test(e.key) || !boardEl.contains(document.activeElement)) return;
    var cx = +document.activeElement.dataset.x, cy = +document.activeElement.dataset.y;
    var dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    var nx = clamp(cx + dir[0], 0, N - 1), ny = clamp(cy + dir[1], 0, N - 1);
    var next = boardEl.querySelector('[data-k="' + nx + '-' + ny + '"]');
    if (next) { next.focus({ preventScroll: true }); e.preventDefault(); }
  });

  /* ---------- panels / game over ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || v.phase !== 'end' || panelOpen) return;
    var w = v.winner;
    var youWon = mode === 'duo' || w < 0 ? null : isYou(w);
    if (youWon) sWin(); else if (youWon === false) sLose(); else sClick();
    var stText = '';
    if (mode === 'cpu') {
      var st = store('stats') || { w: 0, l: 0, d: 0 };
      stText = '\nVs Computer: ' + st.w + (st.w === 1 ? ' win' : ' wins') + ' · ' +
        st.l + (st.l === 1 ? ' loss' : ' losses') + ' · ' +
        st.d + (st.d === 1 ? ' draw' : ' draws') + '.';
    }
    showPanel(Math.ceil(v.moves.length / 2) + ' moves',
      w < 0 ? 'A draw!' : mode === 'duo' ? nameOf(w) + ' wins!' : youWon ? 'You win!' : nameOf(w) + ' wins',
      (w < 0 ? 'The board is full with no line of five.'
        : MARKS[w] + ' ' + nameOf(w) + verb(w, ' makes', ' make') + ' five in a row.') + stText +
        (mode === 'online' ? '\nPlay again if your rival agrees too — colours swap.' : ''),
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch();
        else startLocal(mode);
      },
      'Main menu', openMenu);
  }

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, moves: S.moves, turn: S.turn, blackSlot: blackSlot,
      phase: S.phase, winner: S.winner, winLine: S.winLine, last: S.last
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  /* Firebase RTDB deletes null and empty arrays/objects and stores
     arrays as numeric-keyed objects: normalise everything received
     in relay before use (indices preserved). */
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var a = [];
      Object.keys(v).forEach(function (k) { a[+k] = v[k]; });
      for (var i = 0; i < a.length; i++) if (a[i] === undefined) a[i] = null;
      return a;
    }
    return [];
  }
  function normalizeSnapshot(snap) {
    snap.moves = asArray(snap.moves).map(function (m) { return asArray(m); });
    snap.winLine = snap.winLine ? asArray(snap.winLine).map(function (c) { return asArray(c); }) : null;
    snap.last = snap.last && typeof snap.last === 'object' ? snap.last : null;
    snap.turn = snap.turn === 2 ? 2 : 1;
    snap.blackSlot = snap.blackSlot === 1 ? 1 : 0;
    snap.phase = snap.phase === 'end' ? 'end' : 'play';
    snap.winner = typeof snap.winner === 'number' ? snap.winner : 0;
    return snap;
  }
  function hostReceive(m) {
    if (pingReceive(m)) return;
    if (!room || !room.isHost || !S) return;
    if (m.k === 'move') applyMove(blackSlot === 1 ? 1 : 2, m.x, m.y);  // guest colour; validates turn and point
    else if (m.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }  // host is authoritative
    var wasEnd = G && G.phase === 'end';
    snap = normalizeSnapshot(snap);
    appliedSeq = snap.seq; G = snap; blackSlot = snap.blackSlot;
    localLock = false; hintPoint = null;
    if (snap.last) sStone(snap.last.c);
    if (snap.phase === 'play' && panelOpen) hidePanel();   // rematch started
    if (snap.phase === 'play') { againMe = false; againPeer = false; }
    render();
    if (snap.phase === 'end' && !wasEnd) after(reduced ? 0.4 : 1.0, gameOverPanel);
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = []; hintPoint = null;
    blackSlot = 1 - blackSlot;               // colours swap, black still first
    resetGame();
    broadcast(); render();
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; counted = false;
    localLock = false; hintPoint = null;
    againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    blackSlot = 0;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); showHud(true);
    hidePanel();
    if (r.isHost) {
      resetGame();
      broadcast(); render();
    } else {
      resultEl.textContent = 'Polishing the stones…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, x: d.x, y: d.y, t: d.t };
      if (pingReceive(d)) return;
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    hintPoint = null; cpuToken++;
    var played = store('played') || 0;
    if (m === 'cpu') {
      humanColor = colorChoice ? colorChoice : (played % 2 === 0 ? 1 : 2);
      store('opp', level);
    } else {
      store('opp', 3);
    }
    store('played', played + 1);
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); showHud(true);
    hidePanel();
    resetGame();
    render();
    if (m === 'cpu') maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; hintPoint = null; timers = []; cpuToken++;
    hidePanel();
    stageEl.classList.add('hidden'); showHud(false);
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view(); if (!v || v.phase !== 'play') return;
    if (mode === 'online') {
      showPanel('Paused', 'Five in a Row', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Five in a Row', hudScore.textContent + ' · ' + hudLeft.textContent + '.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function updateRecord() {
    var st = store('stats') || { w: 0, l: 0, d: 0 };
    var played = store('played') || 0;
    recordEl.textContent = (st.w || st.l || st.d || played)
      ? 'Vs Computer: ' + st.w + (st.w === 1 ? ' win' : ' wins') + ' · ' +
        st.l + (st.l === 1 ? ' loss' : ' losses') + ' · ' +
        st.d + (st.d === 1 ? ' draw' : ' draws') +
        (played ? ' · ' + played + (played === 1 ? ' game' : ' games') + ' played' : '')
      : '';
  }

  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('opp', v); });
  segGroup('.seg-btn.col', 'color', colorChoice, function (v) { colorChoice = v; store('color', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Five in a Row', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  // fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSound(); updateRecord();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers + online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      pingTimer -= dt;
      if (pingTimer <= 0) { pingTimer = 2; pingSend({ k: 'ping', t: performance.now() }); }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && v.phase === 'play') { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && v.phase === 'play' && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetGame();
  playing = false;
  requestAnimationFrame(frame);
})();
