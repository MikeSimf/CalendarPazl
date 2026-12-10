/* «Календарь-пазл» — игровая логика и интерфейс. */
(function () {
  'use strict';

  var D = window.PazlData;
  var S = window.PazlSolver;
  var API = window.PazlAPI;

  var ROWS = 5, COLS = 10, TOTAL = 47;
  var MONTHS = D.MONTHS, MONTHS_GEN = D.MONTHS_GEN, MONTHS_NOM = D.MONTHS_NOM;
  var WEEKDAYS = D.WEEKDAYS, WEEKDAYS_FULL = D.WEEKDAYS_FULL, WEEKDAYS_SHORT = D.WEEKDAYS_SHORT;

  function $(id) { return document.getElementById(id); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function mskNow() {
    var n = new Date(Date.now() + 3 * 3600 * 1000);
    return new Date(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(),
      n.getUTCHours(), n.getUTCMinutes(), n.getUTCSeconds());
  }
  function isoDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayISO() { return isoDate(mskNow()); }
  function currentMonth() {
    var n = mskNow();
    return n.getFullYear() + '-' + pad2(n.getMonth() + 1);
  }
  function clamp(v, min, max) { return v < min ? min : (v > max ? max : v); }
  function findPiece(id) {
    for (var i = 0; i < state.pieces.length; i++) if (state.pieces[i].id === id) return state.pieces[i];
    return null;
  }

  var els = {
    board: $('board'), cells: $('cells'), placed: $('placed'), ghosts: $('ghosts'),
    boardwrap: document.querySelector('.boardwrap'),
    statusline: document.getElementById("statusline"),
    trayGrid: $('trayGrid'), trayCount: $('trayCount'),
    dragLayer: $('dragLayer'),
    targetDay: $('targetDay'), targetMonth: $('targetMonth'), targetWeekday: $('targetWeekday'),
    targetSolved: $('targetSolved'),
    ratingValue: $('ratingValue'), avatarLetter: $('avatarLetter'), onlineDot: $('onlineDot'),
    dayScoreValue: $('dayScoreValue'), dayScoreLabel: $('dayScoreLabel'), dayScoreChip: $('dayScoreChip'),
    progressBar: $('progressBar'), statusText: $('statusText'), conflictText: $('conflictText'),
    hintBadge: $('hintBadge'),
    modal: $('modal'), modalCard: $('modalCard'),
    toast: $('toast'), busy: $('busy'), busyText: $('busyText'),
    confetti: $('confetti'), rotateHint: $('rotateHint'),
    updateBar: $('updateBar'), updateVersion: $('updateVersion')
  };

  var state = {
    target: null,
    pieces: [],
    selected: null,
    drag: null,
    viewOnly: false,
    hints: 0,
    solved: false,
    solving: false,
    monthDays: {},
    layout: { cell: 56, gap: 4, pad: 6, pitch: 60, w: 0, h: 0 },
    startedAt: Date.now(),
    layerOrder: [],
    localSolved: {},
    localHints: {},
    sheetYear: 0,
    sheetMonth: 0,
    settings: { confirmHint: true }
  };

  var cellEls = [];
  var press = null;
  var CHECK_SVG = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
  var LOCK_SVG = '<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  var solutionCache = {};
  var modalResolve = null;
  var modalAfterClose = null;

  function needsName() {
    var player = API.player || (API.me && API.me.player) || null;
    if (!player) return false;
    var display = String(player.display_name || '').trim();
    return !display || /^player\d+$/i.test(display);
  }
  var updateInfo = null;
  var updateDownload = { status: 'idle', progress: 0, uri: '', versionCode: 0, version: '', error: '' };
  var updateBarDismissed = false;
  var lastTap = { id: null, time: 0 };
  var toastTimer = null;

  function reportJsError(message, stack) {
    window.__lastError = String(message) + " | " + String(stack || "").slice(0, 300);
    try {
      if (window.PazlNative && window.PazlNative.logError) {
        window.PazlNative.logError(String(message || 'error'), String(stack || ''));
      }
    } catch (e) {}
  }

  window.addEventListener('error', function (e) {
    reportJsError(e.message, (e.error && e.error.stack) || (e.filename + ':' + e.lineno + ':' + e.colno));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    reportJsError('promise: ' + ((r && r.message) || r), (r && r.stack) || '');
  });

  /* ---------------- настройки ---------------- */
  try {
    var saved = JSON.parse(localStorage.getItem('pazl.settings.v1') || '{}');
    if (saved && saved.confirmHint === false) state.settings.confirmHint = false;
  } catch (e) {}

  function saveSettings() {
    try { localStorage.setItem('pazl.settings.v1', JSON.stringify(state.settings)); } catch (e) {}
  }

  /* ---------------- цель ---------------- */
  function targetFromDate(d) {
    return {
      day: d.getDate(),
      month: d.getMonth(),
      weekday: (d.getDay() + 6) % 7,
      dateISO: isoDate(d),
      real: true
    };
  }

  function targetFromISO(iso) {
    var parts = iso.split('-');
    return targetFromDate(new Date(+parts[0], +parts[1] - 1, +parts[2]));
  }

  function targetKey(t) {
    t = t || state.target;
    return t.day + '-' + t.month + '-' + t.weekday;
  }

  function targetCells(t) {
    t = t || state.target;
    var a = D.findLabel(String(t.day));
    var b = D.findLabel(MONTHS[t.month]);
    var c = D.findLabel(WEEKDAYS[t.weekday]);
    return [a, b, c].filter(Boolean);
  }

  function targetKeySet(t) {
    var set = {};
    targetCells(t).forEach(function (rc) { set[rc[0] + ',' + rc[1]] = true; });
    return set;
  }

  function isRatingTarget() {
    return !!state.target.dateISO && state.target.dateISO.slice(0, 7) === currentMonth();
  }

  function dateHuman(t) {
    t = t || state.target;
    return t.day + ' ' + MONTHS_GEN[t.month] + ' · ' + WEEKDAYS_FULL[t.weekday];
  }

  function solvedRecord(iso) {
    if (!iso) return null;
    var server = state.monthDays[iso];
    if (server && server.solved) return server;
    var local = state.localSolved[iso];
    if (local && local.solved) return local;
    return null;
  }

  /* ---------------- фигуры ---------------- */
  function pieceCells(p) { return S.transformCells(p.def.cells, p.rot, p.flipped); }

  function absCells(p) {
    var out = [];
    if (!p.placed) return out;
    var local = pieceCells(p);
    for (var i = 0; i < local.length; i++) {
      out.push([p.placed.r + local[i][0], p.placed.c + local[i][1]]);
    }
    return out;
  }

  function bbox(cells) {
    var maxR = 0, maxC = 0;
    for (var i = 0; i < cells.length; i++) {
      if (cells[i][0] > maxR) maxR = cells[i][0];
      if (cells[i][1] > maxC) maxC = cells[i][1];
    }
    return { maxR: maxR, maxC: maxC, h: maxR + 1, w: maxC + 1 };
  }

  function occupancy(ignoreId) {
    var map = {};
    state.pieces.forEach(function (p) {
      if (!p.placed || p.id === ignoreId) return;
      var cells = absCells(p);
      for (var i = 0; i < cells.length; i++) map[cells[i][0] + ',' + cells[i][1]] = p.id;
    });
    return map;
  }

  function computeStatus() {
    var targetSet = targetKeySet();
    var occ = {};
    var bad = {};
    var placedCount = 0;
    var covered = 0;

    state.pieces.forEach(function (p) {
      if (!p.placed) return;
      placedCount++;
      var cells = absCells(p);
      for (var i = 0; i < cells.length; i++) {
        var r = cells[i][0], c = cells[i][1];
        var key = r + ',' + c;
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) { bad[key] = true; continue; }
        if (targetSet[key]) bad[key] = true;
        if (occ[key]) bad[key] = true;
        occ[key] = p.id;
      }
    });

    Object.keys(occ).forEach(function (key) {
      if (bad[key]) return;
      if (!targetSet[key]) covered++;
    });

    var badPieces = {};
    state.pieces.forEach(function (p) {
      if (!p.placed) return;
      var cells = absCells(p);
      for (var i = 0; i < cells.length; i++) {
        if (bad[cells[i][0] + ',' + cells[i][1]]) { badPieces[p.id] = true; break; }
      }
    });

    return {
      covered: covered,
      placedCount: placedCount,
      bad: bad,
      badPieces: badPieces,
      badCount: Object.keys(badPieces).length,
      complete: placedCount === 8 && covered === TOTAL && Object.keys(bad).length === 0
    };
  }

  /* ---------------- отрисовка поля ---------------- */
  function buildBoard() {
    var frag = document.createDocumentFragment();
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var label = D.BOARD[r][c];
        var div = document.createElement('div');
        div.className = 'cell ' + D.cellType(label);
        div.dataset.r = r;
        div.dataset.c = c;
        var span = document.createElement('span');
        span.className = 'lbl';
        span.textContent = label;
        div.appendChild(span);
        frag.appendChild(div);
        cellEls.push(div);
      }
    }
    els.cells.appendChild(frag);
  }

  function layout() {
    var rect = els.boardwrap.getBoundingClientRect();
    var availW = Math.max(220, rect.width - 4);
    var availH = Math.max(150, rect.height - 26);
    var gap = 4, pad = 6;
    var cell = Math.floor(Math.min((availW - 9 * gap - 2 * pad) / 10, (availH - 4 * gap - 2 * pad) / 5));
    cell = clamp(cell, 22, 104);
    var pitch = cell + gap;
    var bw = cell * 10 + gap * 9 + pad * 2;
    var bh = cell * 5 + gap * 4 + pad * 2;
    state.layout = { cell: cell, gap: gap, pad: pad, pitch: pitch, w: bw, h: bh };

    els.board.style.width = bw + 'px';
    els.board.style.height = bh + 'px';
    els.board.style.setProperty('--cell', cell + 'px');
    els.board.style.setProperty('--gap', gap + 'px');
    if (els.statusline) { els.statusline.style.width = bw + 'px'; els.statusline.style.alignSelf = 'center'; }

    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var el = cellEls[r * COLS + c];
        el.style.left = (pad + c * pitch) + 'px';
        el.style.top = (pad + r * pitch) + 'px';
        el.style.width = cell + 'px';
        el.style.height = cell + 'px';
      }
    }
    renderPlaced();
    renderTray();
  }

  function paintTargets() {
    var set = targetKeySet();
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        cellEls[r * COLS + c].classList.toggle('target', !!set[r + ',' + c]);
      }
    }
  }

  function createPieceEl(p, cell, gap) {
    var cells = pieceCells(p);
    var bb = bbox(cells);
    var el = document.createElement('div');
    el.className = 'piece';
    el.dataset.piece = p.id;
    el.style.width = (bb.w * cell + (bb.w - 1) * gap) + 'px';
    el.style.height = (bb.h * cell + (bb.h - 1) * gap) + 'px';
    for (var i = 0; i < cells.length; i++) {
      var d = document.createElement('div');
      d.className = 'pcell';
      d.style.left = (cells[i][1] * (cell + gap)) + 'px';
      d.style.top = (cells[i][0] * (cell + gap)) + 'px';
      d.style.width = cell + 'px';
      d.style.height = cell + 'px';
      d.style.background = 'linear-gradient(155deg,' + p.def.color + ',' + p.def.dark + ')';
      el.appendChild(d);
    }
    return el;
  }

  function normalizeLayers() {
    var seen = {};
    state.layerOrder = state.layerOrder.filter(function (id) {
      if (seen[id]) return false;
      seen[id] = true;
      var p = findPiece(id);
      return !!(p && p.placed);
    });
    state.layerOrder.forEach(function (id, i) {
      var p = findPiece(id);
      if (p) p.z = i + 1;
    });
    state.pieces.forEach(function (p) {
      if (!p.placed) p.z = 0;
    });
  }

  function bringToFront(p) {
    if (!p) return;
    state.layerOrder = state.layerOrder.filter(function (id) { return id !== p.id; });
    state.layerOrder.push(p.id);
    normalizeLayers();
  }

  function removeFromLayers(p) {
    if (!p) return;
    state.layerOrder = state.layerOrder.filter(function (id) { return id !== p.id; });
    p.z = 0;
    normalizeLayers();
  }

  function renderPlaced() {
    var L = state.layout;
    var st = computeStatus();
    els.placed.innerHTML = '';
    var ordered = state.pieces.filter(function (p) { return !!p.placed; }).sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
    ordered.forEach(function (p) {
      var el = createPieceEl(p, L.cell, L.gap);
      el.style.left = (L.pad + p.placed.c * L.pitch) + 'px';
      el.style.top = (L.pad + p.placed.r * L.pitch) + 'px';
      if (state.selected === p.id) el.classList.add('selected');
      if (p.locked) el.classList.add('locked');
      el.style.zIndex = String(2 + (p.z || 0));
      var cells = absCells(p);
      for (var i = 0; i < cells.length; i++) {
        if (st.bad[cells[i][0] + ',' + cells[i][1]] && el.children[i]) {
          el.children[i].classList.add('bad');
        }
      }
      els.placed.appendChild(el);
    });
  }

  function renderTray() {
    var rect = els.trayGrid.getBoundingClientRect();
    var gap = 6;
    var colW = Math.max(40, (rect.width - gap) / 2);
    var rowH = Math.max(36, (rect.height - gap * 3) / 4);
    var html = '';
    var placed = 0;

    state.pieces.forEach(function (p) {
      if (p.placed) placed++;
      var cells = pieceCells(p);
      var bb = bbox(cells);
      var mc = Math.floor(Math.min((colW - 14) / bb.w, (rowH - 12) / bb.h, 30));
      mc = Math.max(7, mc);
      var mg = Math.max(1, Math.round(mc * 0.14));
      var mw = bb.w * mc + (bb.w - 1) * mg;
      var mh = bb.h * mc + (bb.h - 1) * mg;
      var cls = 'slot';
      if (p.locked) cls += ' locked';
      var slotW = colW;
      var slotH = rowH;
      if (p.placed) cls += ' placed';
      if (state.selected === p.id) cls += ' selected';
      if (state.drag && state.drag.piece === p) cls += ' dragging';

      html += '<div class="' + cls + '" data-piece="' + p.id + '" style="width:' + slotW + 'px;height:' + slotH + 'px">';
      html += '<div class="mini" style="width:' + mw + 'px;height:' + mh + 'px">';
      for (var i = 0; i < cells.length; i++) {
        html += '<i class="pcell" style="left:' + (cells[i][1] * (mc + mg)) + 'px;top:' +
          (cells[i][0] * (mc + mg)) + 'px;width:' + mc + 'px;height:' + mc + 'px;background:linear-gradient(155deg,' +
          p.def.color + ',' + p.def.dark + ')"></i>';
      }
      html += '</div>';
      if (p.placed) {
        html += '<span class="check' + (p.locked ? ' locked' : '') + '">' + (p.locked ? LOCK_SVG : CHECK_SVG) + '</span>';
      }
      html += '</div>';
    });

    els.trayGrid.innerHTML = html;
    els.trayCount.textContent = placed + '/8';
    var lockedCount = 0;
    state.pieces.forEach(function (x) { if (x.locked) lockedCount++; });
    var resetBtn = $('resetBtn');
    if (resetBtn) {
      if (state.viewOnly) {
        resetBtn.textContent = 'День собран';
        resetBtn.disabled = true;
      } else {
        resetBtn.disabled = false;
        resetBtn.textContent = lockedCount ? 'Убрать остальные' : 'Сбросить поле';
      }
    }
  }

  function renderStatus() {
    if (state.viewOnly) {
      var done = solvedRecord(state.target.dateISO);
      var score = done && done.score !== null && done.score !== undefined ? done.score : null;
      els.progressBar.style.width = '100%';
      els.statusText.textContent = 'Собрано' +
        (score !== null ? ' · ' + score + ' баллов' : '') +
        (state.hints ? ' · подсказок ' + state.hints : '') +
        (!isRatingTarget() ? ' · без рейтинга' : '') +
        (done && done.pending ? ' · ждёт отправки' : '') +
        (done && done.rejected ? ' · не отправлено' : '');
      els.conflictText.hidden = true;
      els.hintBadge.hidden = true;
      document.querySelector('.statusline').classList.add('win');
      return;
    }
    var st = computeStatus();
    var pct = Math.round(st.covered / TOTAL * 100);
    els.progressBar.style.width = pct + '%';
    var selected = findPiece(state.selected);
    var prefix = selected ? '«' + selected.def.name + '» · ' : '';
    els.statusText.textContent = prefix + 'закрыто ' + st.covered + ' из ' + TOTAL;
    if (st.badCount > 0) {
      els.conflictText.hidden = false;
      els.conflictText.textContent = st.badCount + (st.badCount === 1 ? ' конфликт' : ' конфликта');
    } else {
      els.conflictText.hidden = true;
    }
    els.hintBadge.hidden = state.solved || !isRatingTarget();
    document.querySelector('.statusline').classList.toggle('win', state.solved);
  }

  function renderHud() {
    var t = state.target;
    els.targetDay.textContent = t.day;
    els.targetMonth.textContent = MONTHS[t.month];
    els.targetWeekday.textContent = WEEKDAYS_SHORT[t.weekday];
    var rec = solvedRecord(t.dateISO);
    els.targetSolved.hidden = !(rec && rec.solved);

    if (isRatingTarget()) {
      var dayScore = state.viewOnly && rec && typeof rec.score === 'number'
        ? rec.score
        : Math.max(0, 1000 - 100 * (state.hints || 0));
      els.dayScoreValue.textContent = dayScore;
      els.dayScoreLabel.textContent = 'за день';
      els.dayScoreChip.classList.remove('dim');
    } else {
      els.dayScoreValue.textContent = '—';
      els.dayScoreLabel.textContent = 'без рейтинга';
      els.dayScoreChip.classList.add('dim');
    }
    els.dayScoreChip.title = 'Сколько даст этот день: 1000 минус 100 за каждую подсказку';

    els.ratingValue.textContent = Math.max(serverRating(), localRating());
    var name = (API.player && (API.player.display_name || API.player.code)) || '';
    els.avatarLetter.textContent = (name || 'P').slice(0, 1).toUpperCase();
    els.onlineDot.classList.toggle('on', API.online);
  }

  function renderAll() {
    paintTargets();
    renderPlaced();
    renderTray();
    renderStatus();
    renderHud();
  }

  /* ---------------- перетаскивание ---------------- */
  function selectPiece(id) {
    state.selected = id;
    renderAll();
  }

  function beginDrag(p, pr, x, y) {
    if (p.locked) { toast('Деталь закреплена подсказкой'); return; }
    lastTap = { id: null, time: 0 };
    var L = state.layout;
    var prev = p.placed;
    state.selected = p.id;
    p.placed = null;
    removeFromLayers(p);
    var el = createPieceEl(p, L.cell, L.gap);
    els.dragLayer.appendChild(el);
    var fw = parseFloat(el.style.width);
    var fh = parseFloat(el.style.height);
    var ox, oy;
    if (pr.board) {
      var scale = pr.rect.width ? fw / pr.rect.width : 1;
      ox = (x - pr.rect.left) * scale;
      oy = (y - pr.rect.top) * scale;
    } else {
      ox = fw / 2;
      oy = fh / 2;
    }
    state.drag = {
      piece: p, pointerId: pr.pointerId, float: el,
      ox: ox, oy: oy, prev: prev, anchor: null, x: x, y: y
    };
    els.board.classList.add('dragging');
    var oldBoardEl = els.placed.querySelector('[data-piece="' + p.id + '"]');
    if (oldBoardEl) oldBoardEl.style.visibility = 'hidden';
    var oldSlot = els.trayGrid.querySelector('.slot[data-piece="' + p.id + '"]');
    if (oldSlot) oldSlot.classList.add('dragging');
    updateDrag(x, y);
    haptic('light');
  }

  function updateDrag(x, y) {
    var d = state.drag;
    if (!d) return;
    d.x = x; d.y = y;
    d.float.style.left = (x - d.ox) + 'px';
    d.float.style.top = (y - d.oy) + 'px';

    var L = state.layout;
    var rect = els.board.getBoundingClientRect();
    var cells = pieceCells(d.piece);
    var bb = bbox(cells);
    var left = x - d.ox - rect.left - L.pad;
    var top = y - d.oy - rect.top - L.pad;
    var c = Math.round(left / L.pitch);
    var r = Math.round(top / L.pitch);
    c = clamp(c, 0, COLS - bb.w);
    r = clamp(r, 0, ROWS - bb.h);

    var margin = L.cell * 0.8;
    var outside = x < rect.left - margin || x > rect.right + margin ||
      y < rect.top - margin || y > rect.bottom + margin;
    d.anchor = outside ? null : { r: r, c: c };
    renderGhost();
  }

  function renderGhost() {
    els.ghosts.innerHTML = '';
    var d = state.drag;
    if (!d || !d.anchor) return;
    var L = state.layout;
    var cells = pieceCells(d.piece);
    var tset = targetKeySet();
    var occ = occupancy(d.piece.id);
    for (var i = 0; i < cells.length; i++) {
      var r = d.anchor.r + cells[i][0];
      var c = d.anchor.c + cells[i][1];
      var key = r + ',' + c;
      var g = document.createElement('div');
      g.className = 'ghost-cell' + ((tset[key] || occ[key] || r < 0 || r >= ROWS || c < 0 || c >= COLS) ? ' bad' : '');
      g.style.left = (L.pad + c * L.pitch) + 'px';
      g.style.top = (L.pad + r * L.pitch) + 'px';
      g.style.width = L.cell + 'px';
      g.style.height = L.cell + 'px';
      els.ghosts.appendChild(g);
    }
  }

  function endDrag() {
    var d = state.drag;
    if (!d) return;
    var anchor = d.anchor;
    d.float.remove();
    els.ghosts.innerHTML = '';
    els.board.classList.remove('dragging');
    state.drag = null;
    if (anchor) {
      d.piece.placed = { r: anchor.r, c: anchor.c };
      bringToFront(d.piece);
      haptic('light');
    } else {
      d.piece.placed = null;
      removeFromLayers(d.piece);
      if (d.prev) toast('Деталь вернулась в лоток');
    }
    renderAll();
    if (anchor) checkWin();
  }

  function reshapeFloat() {
    var d = state.drag;
    if (!d) return;
    var L = state.layout;
    var fresh = createPieceEl(d.piece, L.cell, L.gap);
    d.float.style.width = fresh.style.width;
    d.float.style.height = fresh.style.height;
    while (d.float.firstChild) d.float.removeChild(d.float.firstChild);
    while (fresh.firstChild) d.float.appendChild(fresh.firstChild);
    var fw = parseFloat(d.float.style.width) || 0;
    var fh = parseFloat(d.float.style.height) || 0;
    d.ox = clamp(d.ox, 0, fw);
    d.oy = clamp(d.oy, 0, fh);
    d.float.style.left = (d.x - d.ox) + 'px';
    d.float.style.top = (d.y - d.oy) + 'px';
    updateDrag(d.x, d.y);
  }

  function flipWorld(p, horizontal) {
    var cells = pieceCells(p);
    var bb = bbox(cells);
    var mirrored = [];
    for (var i = 0; i < cells.length; i++) {
      mirrored.push(horizontal
        ? [cells[i][0], bb.maxC - cells[i][1]]
        : [bb.maxR - cells[i][0], cells[i][1]]);
    }
    var o = S.findOrientation(p.def, mirrored);
    if (o) {
      p.rot = o.rot;
      p.flipped = o.flipped;
    }
  }

  function applyTransform(kind) {
    if (state.solved) return;
    var p = state.drag ? state.drag.piece : findPiece(state.selected);
    if (!p) { toast('Сначала выберите деталь'); return; }
    if (p.locked) { toast('Деталь закреплена подсказкой'); return; }
    if (kind === 'flipH') flipWorld(p, true);
    else if (kind === 'flipV') flipWorld(p, false);
    else p.rot = (p.rot + (kind === 'cw' ? 1 : 3)) % 4;
    haptic('light');
    if (state.drag) {
      reshapeFloat();
      return;
    }
    if (p.placed) {
      var bb = bbox(pieceCells(p));
      p.placed.r = clamp(p.placed.r, 0, ROWS - bb.h);
      p.placed.c = clamp(p.placed.c, 0, COLS - bb.w);
    }
    renderAll();
    if (p.placed) checkWin();
  }

  /* ---------------- клавиатура и мышь на вебе ---------------- */
  function isTypingTarget(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function onHotkey(e) {
    if (!els.modal.hidden || isTypingTarget(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var kind = null;
    if (e.code === 'KeyF') kind = 'flipH';
    else if (e.code === 'KeyG') kind = 'flipV';
    else if (e.code === 'KeyR') kind = 'cw';
    else if (e.code === 'KeyT') kind = 'ccw';
    else if (e.code === 'KeyH') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) openHintPicker();
      return;
    }
    if (!kind) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (!state.drag && !findPiece(state.selected)) return;
    applyTransform(kind);
  }

  var lastWheelAt = 0;
  function onGameWheel(e) {
    if (!els.modal.hidden || isTypingTarget(e.target)) return;
    if (e.ctrlKey || e.metaKey) return;
    if (!state.drag && !findPiece(state.selected)) return;
    e.preventDefault();
    e.stopPropagation();
    var now = Date.now();
    if (now - lastWheelAt < 110) return;
    lastWheelAt = now;
    applyTransform(e.deltaY > 0 ? 'cw' : 'ccw');
  }

  var lastRightFlipAt = 0;

  function rightFlip(e) {
    if (!els.modal.hidden || isTypingTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    var now = Date.now();
    if (now - lastRightFlipAt < 450) return;
    lastRightFlipAt = now;
    var pieceEl = e.target && e.target.closest && e.target.closest('[data-piece]');
    if (pieceEl && !pieceEl.closest('.modal')) {
      var p = findPiece(pieceEl.dataset.piece);
      if (p) state.selected = p.id;
    }
    if (!state.drag && !findPiece(state.selected)) return;
    applyTransform('flipH');
  }

  function onAuxMouseDown(e) {
    if (e.button === 2) { rightFlip(e); return; }
    if (e.button !== 3 && e.button !== 4) return;
    if (!els.modal.hidden) return;
    e.preventDefault();
    e.stopPropagation();
    if (!state.drag && !findPiece(state.selected)) return;
    applyTransform(e.button === 3 ? 'flipH' : 'flipV');
  }

  function onContextMenu(e) {
    if (!els.modal.hidden || isTypingTarget(e.target)) return;
    rightFlip(e);
  }

  function onAuxClick(e) {
    if (e.button === 2 || e.button === 3 || e.button === 4) e.preventDefault();
  }

  function onAuxMouseUp(e) {
    if (e.button === 2 || e.button === 3 || e.button === 4) { e.preventDefault(); e.stopPropagation(); }
  }

  /* ---------------- события указателя ---------------- */
  function startPress(e, el) {
    var p = findPiece(el.dataset.piece);
    if (!p) return;
    state.selected = p.id;
    var source = el.querySelector ? el.querySelector('.mini') : null;
    var rect = (source || el).getBoundingClientRect();
    press = {
      id: p.id, pointerId: e.pointerId,
      x: e.clientX, y: e.clientY,
      rect: rect, board: !!p.placed,
      source: el.classList.contains('slot') ? 'tray' : 'board'
    };
    e.preventDefault();
  }

  function onPointerDown(e) {
    if (state.solved) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (state.drag) return;
    if (!els.modal.hidden || !els.busy.hidden) return;
    try { document.body.focus({ preventScroll: true }); } catch (err) { try { document.body.focus(); } catch (e2) {} }
    var pieceEl = e.target.closest && e.target.closest('[data-piece]');
    if (pieceEl && !pieceEl.closest('.modal')) {
      var piece = findPiece(pieceEl.dataset.piece);
      var fromTray = pieceEl.classList.contains('slot');
      var now = Date.now();
      if (fromTray && piece && piece.placed && lastTap.id === piece.id && (now - lastTap.time) < 420) {
        lastTap = { id: null, time: 0 };
        e.preventDefault();
        returnToPool(piece);
        return;
      }
      startPress(e, pieceEl);
      return;
    }
    if (e.target.closest && e.target.closest('.cell')) {
      if (state.selected) { state.selected = null; renderAll(); }
    }
  }

  function onPointerMove(e) {
    if (state.drag) {
      if (e.pointerId !== state.drag.pointerId) return;
      if (e.cancelable) e.preventDefault();
      updateDrag(e.clientX, e.clientY);
      return;
    }
    if (press && e.pointerId === press.pointerId) {
      var dx = e.clientX - press.x, dy = e.clientY - press.y;
      if (Math.sqrt(dx * dx + dy * dy) > 14) {
        var p = findPiece(press.id);
        var pr = press;
        press = null;
        if (p && p.locked) { toast('Деталь закреплена подсказкой'); return; }
        if (p) beginDrag(p, pr, e.clientX, e.clientY);
      }
    }
  }

  function onPointerUp(e) {
    if (e.type === 'pointerup' && e.button !== undefined && e.button !== 0) return;
    if (state.drag) {
      if (e.pointerId !== undefined && e.pointerId !== state.drag.pointerId) return;
      endDrag();
      return;
    }
    if (press && e.pointerId === press.pointerId) {
      var tapped = findPiece(press.id);
      if (press.source === 'tray') lastTap = { id: press.id, time: Date.now() };
      selectPiece(press.id);
      press = null;
    }
  }

  /* ---------------- решение и подсказки ---------------- */
  function nextPaint() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () { requestAnimationFrame(resolve); });
    });
  }

  function busyShow(text) {
    els.busyText.textContent = text || 'Секунду…';
    els.busy.hidden = false;
  }

  function busyHide() { els.busy.hidden = true; }

  function ensureSolution() {
    var key = targetKey();
    if (solutionCache[key]) return Promise.resolve(solutionCache[key]);
    busyShow('Считаю решение…');
    var started = (window.performance && performance.now) ? performance.now() : Date.now();
    return nextPaint().then(function () {
      return new Promise(function (resolve) {
        setTimeout(function () {
          var result = null;
          try {
            result = S.solve(targetCells(), D.PIECE_DEFS, { maxNodes: 14000000 });
          } catch (err) {
            result = null;
          }
          var map = null;
          if (result && result.found) {
            map = {};
            result.placements.forEach(function (pl) {
              var def = D.byId(pl.pieceId);
              var minR = 99, minC = 99;
              pl.cells.forEach(function (rc) {
                if (rc[0] < minR) minR = rc[0];
                if (rc[1] < minC) minC = rc[1];
              });
              var norm = pl.cells.map(function (rc) { return [rc[0] - minR, rc[1] - minC]; });
              var ori = S.findOrientation(def, norm) || { rot: 0, flipped: false };
              map[pl.pieceId] = {
                r: minR, c: minC, rot: ori.rot, flipped: !!ori.flipped, cells: pl.cells
              };
            });
            solutionCache[key] = map;
          }
          var elapsed = ((window.performance && performance.now) ? performance.now() : Date.now()) - started;
          var wait = Math.max(0, 260 - elapsed);
          setTimeout(function () { busyHide(); resolve(map); }, wait);
        }, 30);
      });
    });
  }

  function isAtSolution(p, map) {
    var t = map[p.id];
    if (!t || !p.placed) return false;
    return p.placed.r === t.r && p.placed.c === t.c && p.rot === t.rot && p.flipped === t.flipped;
  }

  function miniPieceHtml(p, cell, gap) {
    var cells = pieceCells(p);
    var bb = bbox(cells);
    var w = bb.w * cell + (bb.w - 1) * gap;
    var h = bb.h * cell + (bb.h - 1) * gap;
    var out = '<span class="hint-mini" style="width:' + w + 'px;height:' + h + 'px">';
    for (var i = 0; i < cells.length; i++) {
      out += '<i class="pcell" style="left:' + (cells[i][1] * (cell + gap)) + 'px;top:' +
        (cells[i][0] * (cell + gap)) + 'px;width:' + cell + 'px;height:' + cell + 'px;background:linear-gradient(155deg,' +
        p.def.color + ',' + p.def.dark + ')"></i>';
    }
    return out + '</span>';
  }

  function openHintPicker() {
    if (state.solved) { toast('Этот день уже собран'); return; }
    if (state.solving || state.hinting) return;

    var items = '';
    var available = 0;
    state.pieces.forEach(function (p) {
      if (!p.locked) available++;
      items += '<button class="hint-item' + (p.locked ? ' locked' : '') + '" data-hint="' + p.id + '"' +
        (p.locked ? ' disabled' : '') + '>' +
        miniPieceHtml(p, 13, 2) +
        '<span class="hint-name">' + p.def.name + '</span>' +
        (p.locked ? '<span class="hint-lock">' + LOCK_SVG + '</span>' : '') +
        '</button>';
    });

    var note = isRatingTarget()
      ? 'Подсказка стоит <b>100 очков рейтинга</b>. Сейчас за день: ' + Math.max(0, 1000 - 100 * state.hints) + ' из 1000.'
      : 'Этот месяц не участвует в рейтинге: подсказка не влияет на результат.';
    if (!available) note = 'Все детали уже подсказаны и закреплены.';

    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Выбери фигуру</h2>' +
      '<p class="sub">Нажми на деталь — она встанет на своё место и закрепится. Пересекающиеся ошибочные детали вернутся в лоток.</p>' +
      '<div class="hint-grid">' + items + '</div>' +
      '<div class="hint-foot"><span>' + note + '</span><button class="btn ghost" data-close>Отмена</button></div>';
    openModal(html, 'hint-picker');
    Array.prototype.forEach.call(els.modalCard.querySelectorAll('[data-hint]'), function (btn) {
      btn.onclick = function () {
        var id = btn.getAttribute('data-hint');
        closeModal();
        applyHintTo(id);
      };
    });
  }

  function applyHintTo(id) {
    var p = findPiece(id);
    if (!p || p.locked) return;
    if (state.solving) return;
    state.solving = true;
    state.hinting = true;
    var finished = false;
    var guard = setTimeout(function () {
      if (finished) return;
      finished = true;
      state.solving = false;
      state.hinting = false;
      busyHide();
      toast('Подсказка не успела посчитаться. Попробуйте ещё раз.', true);
    }, 25000);
    ensureSolution().then(function (map) {
      if (finished) return;
      finished = true;
      clearTimeout(guard);
      state.solving = false;
      state.hinting = false;
      if (!map) { toast('Не удалось найти решение для этой даты', true); return; }
      if (isAtSolution(p, map)) {
        p.locked = true;
        renderAll();
        toast('«' + p.def.name + '» уже на месте и закреплена');
        return;
      }
      var t = map[p.id];
      if (!t) { toast('Для этой детали нет решения', true); return; }

      var tset = {};
      t.cells.forEach(function (rc) { tset[rc[0] + ',' + rc[1]] = true; });
      var removed = [];
      state.pieces.forEach(function (o) {
        if (o === p || !o.placed || o.locked) return;
        var cells = absCells(o);
        for (var i = 0; i < cells.length; i++) {
          if (tset[cells[i][0] + ',' + cells[i][1]]) {
            o.placed = null;
            removeFromLayers(o);
            removed.push(o.def.name);
            break;
          }
        }
      });

      p.rot = t.rot;
      p.flipped = t.flipped;
      p.placed = { r: t.r, c: t.c };
      p.locked = true;
      bringToFront(p);
      state.hints++;
      setHintCount(state.target, state.hints);
      state.selected = p.id;
      haptic('heavy');

      if (isRatingTarget()) {
        API.hint(state.target.dateISO).then(function (res) {
          if (res && res.hints && res.hints > state.hints) {
            state.hints = res.hints;
            setHintCount(state.target, state.hints);
            renderAll();
          }
        }).catch(function () {});
      }

      renderAll();
      var placedEl = els.placed.querySelector('[data-piece="' + p.id + '"]');
      if (placedEl) {
        placedEl.classList.add('just-placed');
        setTimeout(function () { placedEl.classList.remove('just-placed'); }, 600);
      }
      toast(removed.length
        ? '«' + p.def.name + '» на месте · вернули: ' + removed.join(', ')
        : '«' + p.def.name + '» на своём месте');
      checkWin();
    }).catch(function () {
      if (finished) return;
      finished = true;
      clearTimeout(guard);
      state.solving = false;
      state.hinting = false;
      busyHide();
      toast('Не удалось посчитать подсказку', true);
    });
  }

  function returnToPool(p) {
    if (!p) return;
    if (p.locked) { toast('Деталь закреплена подсказкой'); return; }
    if (!p.placed) { selectPiece(p.id); return; }
    p.placed = null;
    removeFromLayers(p);
    state.selected = p.id;
    haptic('light');
    renderAll();
    toast('«' + p.def.name + '» вернулась в лоток');
  }

  function firstUnplaced() {
    for (var i = 0; i < state.pieces.length; i++) if (!state.pieces[i].placed) return state.pieces[i];
    return null;
  }

  /* ---------------- победа ---------------- */
  function checkWin() {
    if (state.solved) return;
    var st = computeStatus();
    if (!st.complete) return;
    state.solved = true;
    state.viewOnly = true;
    state.drag = null;
    var winRating = isRatingTarget();
    var winScore = winRating ? Math.max(0, 1000 - 100 * state.hints) : null;
    var seconds = Math.round((Date.now() - state.startedAt) / 1000);
    recordSolved(state.target, state.hints, winScore, winRating, seconds);
    queuePendingSolves();
    saveSolutionFor(state.target.dateISO);
    haptic('win');
    confetti();
    openWin();
    renderAll();
    submitResult();
  }

  function openWin() {
    var t = state.target;
    var score = isRatingTarget() ? Math.max(0, 1000 - 100 * state.hints) : null;
    var total = Math.max(serverRating(), localRating());
    var html = '' +
      '<div class="win-card">' +
      '<div class="win-badge"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg></div>' +
      '<h2 class="win-title">Собрано!</h2>' +
      '<div class="win-date">' + dateHuman(t) + '</div>' +
      '<div class="win-stats">' +
      '<div class="win-stat"><b>' + state.hints + '</b><span>подсказок</span></div>' +
      '<div class="win-stat"><b id="winScore">' + (score === null ? '—' : score) + '</b><span>за день</span></div>' +
      '<div class="win-stat"><b id="winTotal">' + total + '</b><span>за месяц</span></div>' +
      '</div>' +
      '<div class="win-status" id="winStatus">Сохраняю результат…</div>' +
      (needsName() ? '<div class="win-name" id="winNamePrompt"><label>Как вас показывать в рейтинге?</label>' +
        '<div class="win-name-row"><input id="winNameInput" type="text" maxlength="24" placeholder="Ваше имя" value="' + escapeAttr((API.player && API.player.display_name) || '') + '">' +
        '<button class="btn primary" id="winNameSave">Сохранить</button></div>' +
        '<span>Имя можно изменить позже в профиле.</span></div>' : '') +
      '<div class="win-actions">' +
      '<button class="btn primary" id="winNext">Ещё дата</button>' +
      '<button class="btn ghost" data-close>Закрыть</button>' +
      '</div></div>';
    openModal(html, 'win-modal');
    var next = document.getElementById('winNext');
    if (next) next.onclick = function () { modalAfterClose = null; closeModal(); openDateSheet(); };
    if (needsName()) {
      modalAfterClose = function () { if (needsName()) openProfile({ focusName: true }); };
      var input = document.getElementById('winNameInput');
      var saveName = document.getElementById('winNameSave');
      if (input) setTimeout(function () { input.focus(); input.select(); input.classList.add('focus'); }, 80);
      if (saveName) saveName.onclick = function () {
        var value = input ? input.value.trim() : '';
        if (!value) { toast('Введите имя', true); if (input) input.focus(); return; }
        saveName.disabled = true;
        API.saveName(value).then(function (player) {
          API.player = player;
          var box = document.getElementById('winNamePrompt');
          if (box) box.remove();
          modalAfterClose = null;
          toast('Имя сохранено');
          renderAll();
        }).catch(function (err) {
          saveName.disabled = false;
          toast(err.message || 'Не удалось сохранить имя', true);
        });
      };
    }
  }

  function setWinStatus(text, kind) {
    var el = document.getElementById('winStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'win-status' + (kind ? ' ' + kind : '');
  }

  function submitResult() {
    var t = state.target;
    var key = solvedKey(t);
    var local = state.localSolved[key];

    if (!isRatingTarget()) {
      if (local) { local.pending = false; saveLocalSolved(); }
      setWinStatus('Этот месяц не участвует в рейтинге — результат сохранён на устройстве', 'ok');
      renderAll();
      return;
    }

    var server = t.dateISO ? state.monthDays[t.dateISO] : null;
    if (server && server.solved && !(local && local.pending)) {
      setWinStatus('Этот день уже был собран — рейтинг не изменился', 'ok');
      return;
    }

    var seconds = Math.round((Date.now() - state.startedAt) / 1000);
    API.solve(t.dateISO, state.hints, seconds).then(function (res) {
      if (res.queued) {
        setWinStatus('Сохранено на устройстве. Отправим, когда появится интернет.', '');
        renderAll();
        return;
      }
      if (res.duplicate) {
        if (local) {
          local.pending = false;
          local.rejected = false;
          local.synced = true;
          saveLocalSolved();
        }
        setWinStatus('Результат сохранён', 'ok');
        API.refresh().then(function (me) { applyMe(me); }).catch(function () {});
        renderAll();
        return;
      }
      if (local) {
        local.pending = false;
        local.rejected = false;
        local.synced = true;
        if (typeof res.score === 'number') local.score = res.score;
        saveLocalSolved();
      }
      state.monthDays[t.dateISO] = {
        date: t.dateISO, hints: state.hints,
        score: typeof res.score === 'number' ? res.score : (local ? local.score : 0),
        solved: true
      };
      if (API.me) {
        API.me.rating = res.rating;
        API.me.solved_days = res.solved_days;
        API.me.rank = res.rank;
      }
      var scoreEl = document.getElementById('winScore');
      var totalEl = document.getElementById('winTotal');
      if (scoreEl) scoreEl.textContent = res.score;
      if (totalEl) totalEl.textContent = res.rating;
      setWinStatus('Результат сохранён' + (res.rank ? ' · место в рейтинге: #' + res.rank : ''), 'ok');
      renderAll();
    }).catch(function (err) {
      if (err.status === 409) {
        if (local) { local.pending = false; local.synced = true; saveLocalSolved(); }
        state.monthDays[t.dateISO] = { date: t.dateISO, hints: state.hints, score: null, solved: true };
        setWinStatus('Результат сохранён', 'ok');
        API.refresh().then(function (me) { applyMe(me); }).catch(function () {});
        renderAll();
      } else if (err.status === 400) {
        if (local) { local.pending = false; local.rejected = true; saveLocalSolved(); }
        setWinStatus('Месяц уже закрыт — результат остался только на устройстве', '');
        renderAll();
      } else {
        setWinStatus('Сохранено на устройстве. Отправим, когда появится интернет.', '');
        renderAll();
      }
    });
  }

  function confetti() {
    var colors = ['#ff6f5e', '#f2c14e', '#45c08a', '#3f7fdc', '#e05a8f', '#8b6fe0', '#f8f3e7'];
    for (var i = 0; i < 80; i++) {
      var s = document.createElement('i');
      s.style.left = (Math.random() * 100) + 'vw';
      s.style.background = colors[Math.floor(Math.random() * colors.length)];
      s.style.animationDuration = (2.2 + Math.random() * 1.8) + 's';
      s.style.animationDelay = (Math.random() * 0.5) + 's';
      s.style.setProperty('--dx', ((Math.random() - 0.5) * 40) + 'vw');
      s.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
      s.style.transform = 'rotate(' + (Math.random() * 360) + 'deg)';
      els.confetti.appendChild(s);
    }
    setTimeout(function () { els.confetti.innerHTML = ''; }, 4600);
  }

  /* ---------------- модальные окна ---------------- */
  function openModal(html, cls, resolver) {
    els.modalCard.className = 'modal-card' + (cls ? ' ' + cls : '');
    els.modalCard.innerHTML = html;
    els.modal.hidden = false;
    modalResolve = resolver || null;
  }

  function closeModal(value) {
    if (els.modal.hidden) return;
    els.modal.hidden = true;
    els.modalCard.innerHTML = '';
    var resolver = modalResolve;
    modalResolve = null;
    if (resolver) resolver(value === undefined ? false : value);
    var after = modalAfterClose;
    modalAfterClose = null;
    if (after) setTimeout(after, 60);
  }

  function openDateSheet() {
    var now = mskNow();
    var sy = now.getFullYear();
    var sm = now.getMonth();
    if (state.target && state.target.dateISO) {
      var parts = state.target.dateISO.split('-');
      sy = +parts[0];
      sm = +parts[1] - 1;
    } else if (state.target) {
      sm = state.target.month;
    }
    state.sheetYear = sy;
    state.sheetMonth = sm;
    renderDateSheet();
  }

  function renderDateSheet() {
    var sy = state.sheetYear;
    var sm = state.sheetMonth;
    var monthKey = sy + '-' + pad2(sm + 1);
    var ratingMonth = monthKey === currentMonth();
    var first = new Date(sy, sm, 1);
    var offset = (first.getDay() + 6) % 7;
    var dim = new Date(sy, sm + 1, 0).getDate();
    var today = todayISO();
    var nowYear = mskNow().getFullYear();
    var cal = '';
    var i;

    for (i = 0; i < offset; i++) cal += '<span class="cal-day muted"></span>';
    for (var d = 1; d <= dim; d++) {
      var iso = sy + '-' + pad2(sm + 1) + '-' + pad2(d);
      var rec = solvedRecord(iso);
      var cls = 'cal-day';
      if (iso === today) cls += ' today';
      if (iso === state.target.dateISO) cls += ' selected';
      if (rec && rec.solved) cls += ' solved';
      if (rec && rec.pending) cls += ' pending';
      if (iso > today) cls += ' future';
      var mark = '';
      if (rec && rec.solved) {
        mark = typeof rec.score === 'number' ? String(rec.score) : '✓';
      }
      cal += '<button class="' + cls + '" data-date="' + iso + '"><span>' + d + '</span>' +
        (mark ? '<i class="sc">' + mark + '</i>' : '') + '</button>';
    }

    var monOpts = '';
    for (i = 0; i < 12; i++) {
      monOpts += '<option value="' + i + '"' + (i === sm ? ' selected' : '') + '>' + MONTHS_NOM[i] + '</option>';
    }
    var yearOpts = '';
    var yFrom = nowYear - 80;
    var yTo = nowYear + 30;
    if (sy < yFrom) yFrom = sy;
    if (sy > yTo) yTo = sy;
    for (i = yFrom; i <= yTo; i++) {
      yearOpts += '<option value="' + i + '"' + (i === sy ? ' selected' : '') + '>' + i + '</option>';
    }

    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Целевая дата</h2>' +
      '<p class="sub">Выберите день в календаре. Месяц и год можно менять стрелками или списками.</p>' +
      '<div class="cal-head">' +
      '<button class="cal-arrow" data-sheet-nav="-1" aria-label="Предыдущий месяц">‹</button>' +
      '<select class="cal-select" id="monthSelect" aria-label="Месяц">' + monOpts + '</select>' +
      '<select class="cal-select cal-year" id="yearSelect" aria-label="Год">' + yearOpts + '</select>' +
      '<button class="cal-arrow" data-sheet-nav="1" aria-label="Следующий месяц">›</button>' +
      '<button class="btn ghost" id="todayBtn" style="height:28px;padding:0 10px;font-size:10px">Сегодня</button>' +
      '</div>' +
      '<div class="rating-month-note ' + (ratingMonth ? 'on' : 'off') + '">' +
      (ratingMonth ? 'Рейтинговый месяц — результаты идут в общий зачёт' : 'Этот месяц не участвует в рейтинге — можно тренироваться') +
      '</div>' +
      '<div class="cal-week"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div>' +
      '<div class="cal-grid">' + cal + '</div>' +
      '<div class="cal-legend"><span><i></i>собрано</span><span>число под датой — результат дня</span></div>';
    openModal(html, 'date-modal');

    var monthSelect = document.getElementById('monthSelect');
    if (monthSelect) monthSelect.onchange = function () {
      state.sheetMonth = parseInt(monthSelect.value, 10);
      renderDateSheet();
    };
    var yearSelect = document.getElementById('yearSelect');
    if (yearSelect) yearSelect.onchange = function () {
      state.sheetYear = parseInt(yearSelect.value, 10);
      renderDateSheet();
    };
    var todayBtn = document.getElementById('todayBtn');
    if (todayBtn) todayBtn.onclick = function () {
      setTarget(targetFromDate(mskNow()));
      closeModal();
    };
  }

  function clearLocalProgress() {
    try {
      localStorage.removeItem(KEY_LOCAL_SOLVED);
      localStorage.removeItem(KEY_LOCAL_HINTS);
      localStorage.removeItem(KEY_SOLUTIONS);
      localStorage.removeItem('pazl.outbox.v1');
      localStorage.removeItem('pazl.leaderboard.v1');
    } catch (e) {}
    state.localSolved = {};
    state.localHints = {};
    state.monthDays = {};
    state.hints = 0;
    state.selected = null;
    resetPuzzle(false);
    renderAll();
  }

  function openAuthForm(mode) {
    var isRegister = mode === 'register';
    var current = API.player || {};
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>' + (isRegister ? 'Регистрация' : 'Вход') + '</h2>' +
      '<p class="sub">' + (isRegister
        ? 'Логин заменит текущий playerXXX. Весь прогресс сохранится и будет привязан к новому логину.'
        : 'Введите логин и пароль. Текущий прогресс на этом устройстве будет заменён прогрессом аккаунта.') + '</p>' +
      '<div class="auth-form">' +
      (isRegister ? '<div class="field"><label>Отображаемое имя</label><input type="text" id="authName" maxlength="24" autocomplete="nickname" value="' + escapeAttr(current.display_name || '') + '"></div>' : '') +
      '<div class="field"><label>Логин</label><input type="text" id="authLogin" maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false"></div>' +
      '<div class="field"><label>Пароль</label><input type="password" id="authPassword" maxlength="128" autocomplete="' + (isRegister ? 'new-password' : 'current-password') + '"></div>' +
      '<div class="auth-error" id="authError" hidden></div>' +
      '<div class="modal-actions"><button class="btn primary" id="authSubmit">' + (isRegister ? 'Создать аккаунт' : 'Войти') + '</button>' +
      '<button class="btn ghost" data-close>Отмена</button></div></div>';
    openModal(html, 'auth-modal');
    var login = document.getElementById('authLogin');
    var nameInput = document.getElementById('authName');
    var password = document.getElementById('authPassword');
    var error = document.getElementById('authError');
    var submit = document.getElementById('authSubmit');
    if (login) setTimeout(function () { login.focus(); }, 60);
    function fail(text) {
      if (!error) { toast(text, true); return; }
      error.hidden = false;
      error.textContent = text;
    }
    function go() {
      var lv = login ? login.value.trim() : '';
      var pv = password ? password.value : '';
      var nv = nameInput ? nameInput.value.trim() : '';
      if (isRegister && (nv.length < 2 || nv.length > 24)) { fail('Введите отображаемое имя: от 2 до 24 символов'); return; }
      if (!/^[A-Za-z0-9_.-]{2,32}$/.test(lv)) { fail('Логин: 2–32 символа, латинские буквы, цифры, точка, дефис или подчёркивание'); return; }
      if (!pv) { fail('Введите пароль'); return; }
      submit.disabled = true;
      if (error) error.hidden = true;
      var task = isRegister ? API.registerAccount(lv, pv, nv) : API.login(lv, pv);
      task.then(function (player) {
        closeModal();
        if (isRegister) {
          toast('Аккаунт создан: ' + player.code);
          renderAll();
          return;
        }
        clearLocalProgress();
        toast('Вы вошли как ' + player.code);
        API.refresh().then(function (me) { applyMe(me); renderAll(); }).catch(function () { renderAll(); });
      }).catch(function (err) {
        submit.disabled = false;
        fail(err.message || (isRegister ? 'Не удалось зарегистрироваться' : 'Не удалось войти'));
      });
    }
    if (submit) submit.onclick = go;
    if (password) password.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  }

  function openProfile(options) {
    options = options || {};
    var me = API.me;
    var player = API.player || { code: 'player', name: 'player', display_name: null };
    var name = player.display_name || '';
    var initial = (player.display_name || player.code || 'P').slice(0, 1).toUpperCase();
    var rating = Math.max(serverRating(), localRating());
    var solved = Math.max(serverDays(), localSolvedCount());
    var rank = me && me.rank ? '#' + me.rank : '—';
    var status = API.online ? 'Связь с сервером есть' : 'Нет связи с сервером — результат сохранится позже';
    var registered = !!player.registered;

    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Профиль игрока</h2>' +
      '<p class="sub">' + status + '</p>' +
      '<div class="profile-top"><div class="profile-avatar">' + initial + '</div>' +
      '<div><div class="profile-code">' + escapeAttr(player.code) + '</div><div class="profile-sub">' + (registered ? 'Аккаунт с логином и паролем' : 'Гостевой профиль на этом устройстве') + '</div></div></div>' +
      '<div class="stat-row">' +
      '<div class="stat"><b>' + rating + '</b><span>за месяц</span></div>' +
      '<div class="stat"><b>' + solved + '</b><span>дней собрано</span></div>' +
      '<div class="stat"><b>' + rank + '</b><span>место</span></div>' +
      '</div>' +
      '<div class="profile-form"><div class="field"><label>Отображаемое имя</label>' +
      '<input type="text" id="profileName" maxlength="24" placeholder="' + player.code + '" value="' + escapeAttr(name) + '"></div>' +
      '<button class="btn primary" id="profileSave" style="height:36px">Сохранить</button></div>' +
      '<div class="hint-line"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>' +
      '<span>Если имя не задано, показывается сгенерированное ' + escapeAttr(player.code) + '. Рейтинг считается за календарный месяц: 1000 за собранный день минус 100 за каждую подсказку.</span></div>' +
      (registered ? '' : '<div class="account-note">Зарегистрируйте аккаунт, чтобы входить с других устройств.</div>') +
      '<div class="modal-actions account-actions">' +
      (registered ? '' : '<button class="btn primary" id="profileRegister">Зарегистрироваться</button>') +
      '<button class="btn ghost" id="profileLogin">Войти</button></div>' +
      '<div class="modal-actions"><button class="btn ghost" id="profileRating">Рейтинг игроков</button>' +
      '<button class="btn ghost" id="profileRetry">Обновить</button></div>';
    openModal(html, 'profile-modal');
    if (options.focusName) {
      setTimeout(function () {
        var input = document.getElementById('profileName');
        if (!input) return;
        input.focus();
        input.select();
        input.classList.add('focus');
        if (input.scrollIntoView) input.scrollIntoView({ block: 'center' });
      }, 80);
    }

    var save = document.getElementById('profileSave');
    if (save) save.onclick = function () {
      var value = document.getElementById('profileName').value.trim();
      save.disabled = true;
      API.saveName(value).then(function () {
        toast('Имя сохранено');
        closeModal();
        renderAll();
      }).catch(function (err) {
        save.disabled = false;
        toast(err.message || 'Не удалось сохранить имя', true);
      });
    };
    var profileRating = document.getElementById('profileRating');
    if (profileRating) profileRating.onclick = function () { closeModal(); openRating(); };
    var profileRegister = document.getElementById('profileRegister');
    if (profileRegister) profileRegister.onclick = function () { openAuthForm('register'); };
    var profileLogin = document.getElementById('profileLogin');
    if (profileLogin) profileLogin.onclick = function () { openAuthForm('login'); };
    var retry = document.getElementById('profileRetry');
    if (retry) retry.onclick = function () {
      retry.disabled = true;
      API.init().then(function (me) {
        applyMe(me);
        toast('Профиль обновлён');
        closeModal();
        renderAll();
      }).catch(function () {
        retry.disabled = false;
        toast('Сервер недоступен', true);
      });
    };
  }

  function ratingNumber(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function ratingRows(data, stale) {
    var players = data.players || [];
    var me = data.me || null;
    var myCode = (API.player && API.player.code) || '';
    var rows = '';
    var i;
    for (i = 0; i < players.length; i++) {
      var p = players[i];
      rows += '<tr class="' + (p.code === myCode ? 'me' : '') + '">' +
        '<td class="rank">' + p.rank + '</td>' +
        '<td class="name">' + escapeAttr(p.name || p.code) + '</td>' +
        '<td class="days">' + p.days + '</td>' +
        '<td class="score">' + ratingNumber(p.rating) + '</td>' +
        '</tr>';
    }
    if (me && !players.some(function (p) { return p.code === myCode; })) {
      rows += '<tr class="me"><td class="rank">' + me.rank + '</td>' +
        '<td class="name">' + escapeAttr(me.name || me.code) + '</td>' +
        '<td class="days">' + me.days + '</td>' +
        '<td class="score">' + ratingNumber(me.rating) + '</td></tr>';
    }
    if (!rows) {
      rows = '<tr><td colspan="4" class="rating-empty">Пока никто не собрал ни одного дня в этом месяце. Станьте первым.</td></tr>';
    }
    var total = data.total_players;
    if (typeof total !== 'number') total = players.length;
    var status = stale
      ? 'Нет связи — показан сохранённый рейтинг'
      : 'Игроков в таблице: ' + total + ' · обновлено только что';
    var monthLabel = MONTHS_NOM[Number(currentMonth().slice(5, 7)) - 1] + ' ' + currentMonth().slice(0, 4);
    return '<div class="rating-month">' + monthLabel + '</div>' +
      '<div class="rating-table-wrap"><table class="rating-table">' +
      '<thead><tr><th>#</th><th>Игрок</th><th>Дней</th><th>Рейтинг</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="rating-status" id="ratingStatus">' + status + '</div>';
  }

  function renderRating(data, stale) {
    var box = document.getElementById('ratingList');
    if (!box) return;
    box.innerHTML = ratingRows(data, stale);
    var refresh = document.getElementById('ratingRefresh');
    if (refresh) refresh.disabled = false;
  }

  function loadRating() {
    var box = document.getElementById('ratingList');
    if (!box) return;
    box.innerHTML = '<div class="rating-loading">Загружаю рейтинг…</div>';
    var refresh = document.getElementById('ratingRefresh');
    if (refresh) refresh.disabled = true;
    API.leaderboard().then(function (data) {
      if (!document.getElementById('ratingList')) return;
      renderRating(data, false);
      try { localStorage.setItem('pazl.leaderboard.v1', JSON.stringify(data)); } catch (e) {}
    }).catch(function () {
      if (!document.getElementById('ratingList')) return;
      var cached = null;
      try { cached = JSON.parse(localStorage.getItem('pazl.leaderboard.v1') || 'null'); } catch (e) {}
      if (cached && cached.month === currentMonth()) renderRating(cached, true);
      else {
        box.innerHTML = '<div class="rating-loading">Рейтинг временно недоступен. Проверьте связь и попробуйте ещё раз.</div>';
        if (refresh) refresh.disabled = false;
      }
    });
  }

  function openRating() {
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Рейтинг игроков</h2>' +
      '<p class="sub">За собранный день — 1000 баллов минус 100 за каждую подсказку.</p>' +
      '<div id="ratingList" class="rating-list"><div class="rating-loading">Загружаю рейтинг…</div></div>' +
      '<div class="modal-actions"><button class="btn ghost" id="ratingRefresh">Обновить</button>' +
      '<button class="btn primary" data-close>Закрыть</button></div>';
    openModal(html, 'rating-modal');
    var refresh = document.getElementById('ratingRefresh');
    if (refresh) refresh.onclick = loadRating;
    loadRating();
  }

  function openRules() {
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Как играть</h2>' +
      '<p class="sub">Вечный календарь: восемь деталей и поле 5×10.</p>' +
      '<div class="rules-list">' +
      rule(1, 'Выберите дату', 'Откройте календарь и выберите день. Месяц и год переключаются стрелками или списками. Клетки даты подсвечены на поле.') +
      rule(2, 'Закройте всё остальное', 'Восемь деталей должны закрыть все 47 оставшихся клеток — без пересечений и выходов за границы.') +
      rule(3, 'Двигайте, вращайте, переворачивайте', 'Тяните деталь из лотка на поле. Кнопки слева поворачивают на ±90° и переворачивают выбранную деталь. Это удобно делать второй рукой, пока первая держит деталь.') +
      rule(4, 'Красное — это ошибка', 'Деталь можно поставить даже с пересечением: конфликтующие клетки подсветятся красной штриховкой. Победа засчитывается, только когда конфликтов нет.') +
      rule(5, 'Подсказка', 'Выберите деталь и нажмите «совет» — программа поставит её на правильное место. Если она пересекается с неправильно стоящими деталями, они вернутся в лоток.') +
      rule(6, 'Рейтинг', 'За каждый собранный день месяца — 1000 баллов минус 100 за каждую подсказку. Один день засчитывается один раз. Рейтинг суммируется за месяц.') +
      '</div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>Понятно</button></div>';
    openModal(html, 'rules-modal');
  }

  function rule(n, title, text) {
    return '<div class="rule-item"><span class="rule-num">' + n + '</span><p><b>' + title + '.</b> ' + text + '</p></div>';
  }

  function openMenu() {
    var download = API.isNative ? '' :
      '<a class="menu-item" href="https://pazl.imikea.ru/pazl.apk"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v3h16v-3"/></svg>Скачать для Android<i class="chev"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></i></a>';
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Меню</h2>' +
      '<div class="menu-list">' +
      '<button class="menu-item" data-menu="rules"><svg viewBox="0 0 24 24"><path d="M4 5h16v15H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>Правила игры</button>' +
      '<button class="menu-item" data-menu="rating"><svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>Рейтинг игроков<i class="chev"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></i></button>' +
      download +
      (updateMenuLabel() ? '<button class="menu-item" data-menu="update"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v3h16v-3"/></svg>' + escapeAttr(updateMenuLabel()) + '<i class="chev"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></i></button>' : '') +
      (API.isNative ? '<button class="menu-item" data-menu="checkupdate"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v6h-6"/></svg>Проверить обновление</button>' : '') +
      '<button class="menu-item" data-menu="about"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>О приложении</button>' +
      '</div>' +
      '<p class="free-note" style="margin-top:14px">Календарь-пазл · ' + (API.isNative ? 'Android ' + (API.appVersion || '') : 'веб-версия') + '</p>';
    openModal(html, 'menu-modal');
    Array.prototype.forEach.call(els.modalCard.querySelectorAll('[data-menu]'), function (btn) {
      btn.onclick = function () {
        var act = btn.dataset.menu;
        if (act === 'rules') openRules();
        else if (act === 'about') openAbout();
        else if (act === 'rating') openRating();
        else if (act === 'update') handleUpdateMenu();
        else if (act === 'checkupdate') { closeModal(); manualUpdateCheck(); }
      };
    });
  }

  function openAbout() {
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Календарь-пазл</h2>' +
      '<p class="sub">Головоломка на каждый день. Восемь фигур, поле с числами, месяцами и днями недели.</p>' +
      '<div class="hint-line"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg><span>Версия ' + (API.appVersion || '1.0.13') + '. Сервер: pazl.imikea.ru.</span></div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>Закрыть</button></div>';
    openModal(html, 'about-modal');
  }

  function localVersionCode() {
    try { return Number(window.PazlNative && window.PazlNative.versionCode()) || 0; } catch (e) { return 0; }
  }

  function nativeUpdateState() {
    if (!window.PazlNative || !window.PazlNative.updateState) return null;
    try {
      var raw = window.PazlNative.updateState();
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function clearNativeUpdate() {
    try { if (window.PazlNative && window.PazlNative.clearUpdate) window.PazlNative.clearUpdate(); } catch (e) {}
    updateDownload = { status: 'idle', progress: 0, uri: '', versionCode: 0, version: '', error: '' };
  }

  function updateMenuLabel() {
    if (updateDownload.status === 'ready') return 'Установить обновление';
    if (updateDownload.status === 'downloading') return 'Загрузка обновления · ' + (updateDownload.progress || 0) + '%';
    if (updateDownload.status === 'failed') return 'Повторить загрузку';
    if (updateInfo && updateInfo.version) return 'Обновить до ' + updateInfo.version;
    return '';
  }

  function renderUpdateBar() {
    if (!els.updateBar) return;
    var text = $('updateText');
    var pctEl = $('updatePercent');
    var wrap = $('updateProgressWrap');
    var bar = $('updateProgress');
    var btn = $('updateInstall');
    var dot = $('updateDot');
    if (!text || !btn) return;

    var version = updateDownload.version || (updateInfo && updateInfo.version) || '';
    var pct = Math.max(0, Math.min(100, updateDownload.progress || 0));
    var st = updateDownload.status;

    if (st === 'ready') {
      text.innerHTML = 'Обновление ' + (version ? '<b>' + escapeAttr(version) + '</b> ' : '') + 'загружено';
      if (btn) { btn.textContent = 'Установить'; btn.disabled = false; }
    } else if (st === 'downloading') {
      text.textContent = 'Загрузка обновления';
      if (btn) { btn.textContent = 'Загрузка…'; btn.disabled = true; }
    } else if (st === 'failed') {
      text.textContent = 'Не удалось скачать обновление';
      if (btn) { btn.textContent = 'Повторить'; btn.disabled = false; }
    } else {
      text.innerHTML = 'Новая версия ' + (version ? '<b>' + escapeAttr(version) + '</b>' : '');
      if (btn) { btn.textContent = 'Обновить'; btn.disabled = false; }
    }

    if (pctEl) pctEl.textContent = (st === 'downloading' || st === 'ready') ? pct + '%' : '';
    if (wrap) wrap.classList.toggle('on', st === 'downloading' || st === 'ready');
    if (bar) bar.style.width = pct + '%';
    if (dot) {
      dot.classList.toggle('ready', st === 'ready');
      dot.classList.toggle('error', st === 'failed');
    }
    if (st === 'ready') updateBarDismissed = false;
    els.updateBar.hidden = updateBarDismissed && st !== 'ready';
    var mb = $('menuBtn');
    if (mb) mb.classList.toggle('has-update', st !== 'idle');
  }

  function applyNativeUpdate(st, fallback) {
    if (!st) return false;
    if (st.status === 'ready' && st.versionCode) {
      updateDownload = {
        status: 'ready', progress: 100, uri: st.uri || '',
        versionCode: Number(st.versionCode) || 0, version: st.version || (fallback && fallback.version) || '', error: ''
      };
      updateInfo = fallback || { version: updateDownload.version, versionCode: updateDownload.versionCode, url: '' };
      renderUpdateBar();
      return true;
    }
    if (st.status === 'downloading' && st.versionCode) {
      updateDownload = {
        status: 'downloading', progress: Number(st.progress) || 0, uri: '',
        versionCode: Number(st.versionCode) || 0, version: st.version || (fallback && fallback.version) || '', error: ''
      };
      if (fallback) updateInfo = fallback;
      renderUpdateBar();
      return true;
    }
    if (st.status === 'failed') {
      updateDownload = {
        status: 'failed', progress: 0, uri: '',
        versionCode: Number(st.versionCode) || 0, version: st.version || (fallback && fallback.version) || '', error: ''
      };
      if (fallback) updateInfo = fallback;
      renderUpdateBar();
      return true;
    }
    return false;
  }

  function checkDownloadedUpdate() {
    if (!API.isNative) return false;
    var st = nativeUpdateState();
    if (!st) return false;
    var local = localVersionCode();
    if (st.status === 'ready' && st.versionCode && Number(st.versionCode) > local) {
      updateBarDismissed = false;
      return applyNativeUpdate(st, null);
    }
    if (st.status === 'downloading' && st.versionCode && Number(st.versionCode) > local) {
      return applyNativeUpdate(st, null);
    }
    if (st.status === 'ready' && st.versionCode && Number(st.versionCode) <= local) clearNativeUpdate();
    return false;
  }

  function manualUpdateCheck() {
    if (!API.isNative) { toast('Обновления доступны в приложении для Android'); return; }
    var st = nativeUpdateState();
    var local = localVersionCode();
    if (st && st.status === 'ready' && Number(st.versionCode) > local) {
      updateBarDismissed = false;
      applyNativeUpdate(st, updateInfo);
      toast('Обновление уже скачано — нажмите «Установить»');
      return;
    }
    if (st && st.status === 'downloading') {
      updateBarDismissed = false;
      applyNativeUpdate(st, updateInfo);
      toast('Обновление уже скачивается');
      return;
    }
    toast('Проверяю обновление…');
    API.version().then(function (v) {
      if (!v || !v.versionCode) throw new Error('bad version');
      local = localVersionCode();
      if (Number(v.versionCode) <= local) {
        updateInfo = null;
        updateDownload = { status: 'idle', progress: 0, uri: '', versionCode: 0, version: '', error: '' };
        if (els.updateBar) els.updateBar.hidden = true;
        var mb = $('menuBtn');
        if (mb) mb.classList.remove('has-update');
        toast('У вас последняя версия');
        return;
      }
      updateInfo = v;
      updateDownload = {
        status: 'available', progress: 0, uri: '',
        versionCode: Number(v.versionCode) || 0, version: v.version || '', error: ''
      };
      updateBarDismissed = false;
      renderUpdateBar();
      toast('Доступно обновление ' + v.version);
    }).catch(function () {
      toast('Не удалось проверить обновление', true);
    });
  }

  function checkUpdate() {
    if (!API.isNative || !window.PazlNative) return;
    var st = nativeUpdateState();
    var local = localVersionCode();
    if (st && st.status === 'ready' && st.versionCode && Number(st.versionCode) > local) {
      updateBarDismissed = false;
      applyNativeUpdate(st, null);
      return;
    }
    API.version().then(function (v) {
      if (!v || !v.versionCode) return;
      if (Number(v.versionCode) <= local) {
        if (st && st.status !== 'idle') clearNativeUpdate();
        return;
      }
      updateInfo = v;
      if (st && Number(st.versionCode) === Number(v.versionCode) && (st.status === 'ready' || st.status === 'downloading')) {
        applyNativeUpdate(st, v);
        return;
      }
      if (st && st.versionCode && Number(st.versionCode) !== Number(v.versionCode) && st.status !== 'idle') {
        clearNativeUpdate();
      }
      updateDownload = {
        status: 'available', progress: 0, uri: '',
        versionCode: Number(v.versionCode) || 0, version: v.version || '', error: ''
      };
      var dismissed = null;
      try { dismissed = localStorage.getItem('pazl.updateDismissed'); } catch (e) {}
      updateBarDismissed = dismissed === String(v.versionCode);
      renderUpdateBar();
    }).catch(function () {
      if (st) applyNativeUpdate(st, null);
    });
  }

  function startUpdate() {
    if (!updateInfo || !updateInfo.url) { toast('Ссылка обновления недоступна', true); return; }
    if (updateDownload.status === 'downloading') {
      updateBarDismissed = false;
      renderUpdateBar();
      return;
    }
    if (window.PazlNative && window.PazlNative.startUpdate) {
      updateDownload = {
        status: 'downloading', progress: 0, uri: '',
        versionCode: Number(updateInfo.versionCode) || 0, version: updateInfo.version || '', error: ''
      };
      updateBarDismissed = false;
      renderUpdateBar();
      try {
        window.PazlNative.startUpdate(updateInfo.url, updateInfo.versionCode, updateInfo.version || '');
      } catch (e) {
        window.PazlUpdate.onError(String(e && e.message || e));
      }
      return;
    }
    location.href = updateInfo.url;
  }

  function installUpdate() {
    if (updateDownload.status === 'ready') {
      if (updateDownload.uri && window.PazlNative && window.PazlNative.installUpdate) {
        try { window.PazlNative.installUpdate(updateDownload.uri); return; } catch (e) {}
      }
      toast('Файл обновления не найден — скачайте заново', true);
      updateDownload.status = 'available';
      renderUpdateBar();
      return;
    }
    if (updateDownload.status === 'downloading') {
      updateBarDismissed = false;
      renderUpdateBar();
      return;
    }
    startUpdate();
  }

  function handleUpdateMenu() {
    if (updateDownload.status === 'ready') installUpdate();
    else if (updateDownload.status === 'downloading') {
      updateBarDismissed = false;
      renderUpdateBar();
    } else startUpdate();
  }

  window.PazlUpdate = {
    onProgress: function (pct) {
      updateDownload.status = 'downloading';
      updateDownload.progress = Number(pct) || 0;
      renderUpdateBar();
    },
    onReady: function (uri) {
      updateDownload.status = 'ready';
      updateDownload.progress = 100;
      updateDownload.uri = uri || '';
      updateBarDismissed = false;
      renderUpdateBar();
    },
    onError: function (message) {
      updateDownload.status = 'failed';
      updateDownload.error = String(message || '');
      updateBarDismissed = false;
      renderUpdateBar();
    }
  };

  function escapeAttr(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  var KEY_LOCAL_SOLVED = 'pazl.localSolved.v1';
  var KEY_LOCAL_HINTS = 'pazl.localHints.v1';

  function loadLocalHints() {
    try { return JSON.parse(localStorage.getItem(KEY_LOCAL_HINTS) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveLocalHints() {
    try { localStorage.setItem(KEY_LOCAL_HINTS, JSON.stringify(state.localHints)); } catch (e) {}
  }

  function hintKey(t) {
    if (!t) return '';
    return t.dateISO || ('free:' + t.day + '-' + t.month + '-' + t.weekday);
  }

  function getLocalHints(t) {
    var v = state.localHints[hintKey(t)];
    return typeof v === 'number' ? v : 0;
  }

  function setHintCount(t, n) {
    var key = hintKey(t);
    if (!key) return;
    state.localHints[key] = Math.max(0, n | 0);
    saveLocalHints();
  }

  function loadLocalSolved() {
    try { return JSON.parse(localStorage.getItem(KEY_LOCAL_SOLVED) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveLocalSolved() {
    try { localStorage.setItem(KEY_LOCAL_SOLVED, JSON.stringify(state.localSolved)); } catch (e) {}
  }

  function solvedKey(t) {
    if (!t) return '';
    return t.dateISO || ('free:' + t.day + '-' + t.month + '-' + t.weekday);
  }

  function localSolvedRecord(iso) {
    var rec = state.localSolved[iso];
    return rec && rec.solved ? rec : null;
  }

  function recordSolved(t, hints, score, pending, seconds) {
    var key = solvedKey(t);
    var rec = {
      key: key,
      date: t.dateISO || null,
      day: t.day,
      month: t.month,
      weekday: t.weekday,
      hints: hints,
      score: score,
      solved: true,
      pending: !!pending,
      rejected: false,
      rating: isRatingTarget(),
      at: Date.now(),
      seconds: seconds || 0
    };
    state.localSolved[key] = rec;
    saveLocalSolved();
    return rec;
  }

  function serverRating() {
    var me = API.me;
    return me && me.month === currentMonth() ? (me.rating || 0) : 0;
  }

  function serverDays() {
    var me = API.me;
    return me && me.month === currentMonth() ? (me.solved_days || 0) : 0;
  }

  function localRating() {
    var month = currentMonth();
    var sum = 0;
    Object.keys(state.localSolved).forEach(function (k) {
      var r = state.localSolved[k];
      if (r && r.solved && r.rating && r.date && r.date.slice(0, 7) === month && typeof r.score === 'number') {
        sum += r.score;
      }
    });
    return sum;
  }

  function localSolvedCount() {
    var n = 0;
    Object.keys(state.localSolved).forEach(function (k) {
      var r = state.localSolved[k];
      if (r && r.solved && r.rating && r.date && r.date.slice(0, 7) === currentMonth()) n++;
    });
    return n;
  }

  function queuePendingSolves() {
    Object.keys(state.localSolved).forEach(function (k) {
      var r = state.localSolved[k];
      if (r && r.solved && r.pending && !r.rejected && r.date) {
        API.queueSolve({ date: r.date, hints: r.hints || 0, seconds: r.seconds || 0, at: r.at || Date.now() });
      }
    });
  }

  var KEY_SOLUTIONS = 'pazl.solutions.v1';

  function loadSavedSolutions() {
    try { return JSON.parse(localStorage.getItem(KEY_SOLUTIONS) || '{}'); } catch (e) { return {}; }
  }

  function saveSolutionFor(date) {
    if (!date) return;
    var payload = {};
    var count = 0;
    state.pieces.forEach(function (p) {
      if (!p.placed) return;
      count++;
      payload[p.id] = { r: p.placed.r, c: p.placed.c, rot: p.rot, flipped: p.flipped };
    });
    if (count !== 8) return;
    try {
      var all = loadSavedSolutions();
      all[date] = payload;
      var keys = Object.keys(all).sort();
      while (keys.length > 62) {
        delete all[keys.shift()];
      }
      localStorage.setItem(KEY_SOLUTIONS, JSON.stringify(all));
    } catch (e) {}
  }

  function getSavedSolution(date) {
    if (!date) return null;
    var all = loadSavedSolutions();
    return all[date] || null;
  }

  function applyPlacements(map) {
    state.layerOrder = [];
    var ordered = state.pieces.slice().sort(function (a, b) {
      var ta = map[a.id], tb = map[b.id];
      return (ta ? ta.r * 100 + ta.c : 99999) - (tb ? tb.r * 100 + tb.c : 99999);
    });
    ordered.forEach(function (p) {
      var t = map[p.id];
      if (!t) { p.placed = null; p.z = 0; return; }
      p.rot = t.rot;
      p.flipped = !!t.flipped;
      p.placed = { r: t.r, c: t.c };
      p.locked = true;
      bringToFront(p);
    });
    normalizeLayers();
    state.selected = null;
    state.solved = true;
    state.viewOnly = true;
    state.drag = null;
    els.ghosts.innerHTML = '';
    els.board.classList.remove('dragging');
    renderAll();
  }

  function showSolvedDate(iso) {
    var rec = solvedRecord(iso);
    state.hints = rec && rec.hints ? rec.hints : 0;
    var saved = getSavedSolution(iso);
    if (saved) { applyPlacements(saved); return; }
    busyShow('Показываю решение…');
    ensureSolution().then(function (map) {
      busyHide();
      if (!map) { toast('Не удалось показать решение этого дня', true); return; }
      applyPlacements(map);
      saveSolutionFor(iso);
    }).catch(function () {
      busyHide();
      toast('Не удалось показать решение этого дня', true);
    });
  }

  /* ---------------- цель и сброс ---------------- */
  function setTarget(t) {
    if (state.target) {
      if (t.dateISO && state.target.dateISO === t.dateISO) return;
      if (!t.dateISO && !state.target.dateISO && targetKey(t) === targetKey(state.target)) return;
    }
    state.target = t;
    var rec = t.dateISO ? solvedRecord(t.dateISO) : null;
    state.hints = Math.max(getLocalHints(t), rec && rec.hints ? rec.hints : 0);
    if (state.hints) setHintCount(t, state.hints);
    state.viewOnly = false;
    resetPuzzle(false);
    if (rec && rec.solved) showSolvedDate(t.dateISO);
    else renderAll();
  }

  function resetPuzzle(keepLocked) {
    state.pieces.forEach(function (p) {
      if (keepLocked && p.locked) return;
      p.placed = null;
      p.rot = 0;
      p.flipped = false;
      p.locked = false;
      p.z = 0;
    });
    state.layerOrder = [];
    state.selected = null;
    state.solved = false;
    state.viewOnly = false;
    state.startedAt = Date.now();
    state.drag = null;
    els.ghosts.innerHTML = '';
    els.board.classList.remove('dragging');
    renderAll();
  }

  function applyMe(me) {
    if (!me) { renderAll(); return; }
    state.monthDays = {};
    (me.days || []).forEach(function (d) { state.monthDays[d.date] = d; });
    if (me.player) API.player = me.player;

    (me.days || []).forEach(function (d) {
      if (!d || !d.solved || !d.date) return;
      var date = String(d.date);
      var parts = date.split('-');
      if (parts.length !== 3) return;
      var y = parseInt(parts[0], 10), m = parseInt(parts[1], 10), day = parseInt(parts[2], 10);
      if (!y || !m || !day) return;
      var dt = new Date(y, m - 1, day);
      var rec = state.localSolved[date];
      if (!rec) {
        rec = {
          key: date, date: date, day: day, month: m - 1,
          weekday: (dt.getDay() + 6) % 7,
          hints: 0, score: null, solved: true, pending: false,
          rejected: false, synced: true,
          rating: date.slice(0, 7) === currentMonth(),
          at: Date.now(), seconds: 0
        };
        state.localSolved[date] = rec;
      }
      rec.solved = true;
      rec.pending = false;
      rec.rejected = false;
      rec.synced = true;
      rec.rating = date.slice(0, 7) === currentMonth();
      if (typeof d.score === 'number') rec.score = d.score;
      if (typeof d.hints === 'number') rec.hints = d.hints;
      if (typeof d.seconds === 'number') rec.seconds = d.seconds;
    });

    Object.keys(state.localSolved).forEach(function (key) {
      var loc = state.localSolved[key];
      if (!loc || !loc.solved || !loc.date) return;
      var server = state.monthDays[loc.date];
      if (server && server.solved) {
        loc.pending = false;
        loc.rejected = false;
        loc.synced = true;
        if (typeof server.score === 'number') loc.score = server.score;
        if (typeof server.hints === 'number') loc.hints = Math.max(loc.hints || 0, server.hints);
      } else if (loc.pending && !loc.rejected) {
        API.queueSolve({ date: loc.date, hints: loc.hints || 0, seconds: loc.seconds || 0, at: loc.at || Date.now() });
      }
    });
    saveLocalSolved();

    var rec = state.target && state.target.dateISO ? solvedRecord(state.target.dateISO) : null;
    if (rec && rec.hints) state.hints = Math.max(state.hints, rec.hints);
    if (state.target) {
      var localHints = getLocalHints(state.target);
      if (localHints > state.hints) state.hints = localHints;
      state.hints = Math.max(state.hints, rec && rec.hints ? rec.hints : 0);
      setHintCount(state.target, state.hints);
    }
    if (rec && rec.solved && !state.solved && !state.drag && state.pieces.every(function (p) { return !p.placed; })) {
      showSolvedDate(state.target.dateISO);
      return;
    }
    renderAll();
  }

  /* ---------------- утилиты ---------------- */
  function haptic(kind) {
    if (window.PazlNative && window.PazlNative.haptic) {
      try { window.PazlNative.haptic(kind || 'light'); } catch (e) {}
    } else if (navigator.vibrate) {
      try { navigator.vibrate(kind === 'win' ? 70 : (kind === 'heavy' ? 18 : 8)); } catch (e) {}
    }
  }

  function toast(message, isError) {
    els.toast.textContent = message;
    els.toast.className = 'toast show' + (isError ? ' err' : '');
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.className = 'toast';
      setTimeout(function () { els.toast.hidden = true; }, 200);
    }, 2800);
  }

  /* ---------------- события ---------------- */
  function bindPress(el, fn) {
    if (!el) return;
    var fired = false;
    function go(e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (fired) return;
      fired = true;
      setTimeout(function () { fired = false; }, 350);
      fn();
    }
    if (window.PointerEvent) el.addEventListener('pointerdown', go, { passive: false });
    el.addEventListener('touchstart', go, { passive: false });
    el.addEventListener('click', go);
  }

  function bindEvents() {
    if (window.PointerEvent) {
      window.addEventListener('pointerdown', onPointerDown, { passive: false });
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    } else {
      document.addEventListener('touchstart', function (e) {
        var t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        onPointerDown({ clientX: t.clientX, clientY: t.clientY, pointerId: t.identifier, button: 0, target: e.target, cancelable: e.cancelable, preventDefault: function () { e.preventDefault(); } });
      }, { passive: false, capture: true });
      document.addEventListener('touchmove', function (e) {
        var t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        onPointerMove({ clientX: t.clientX, clientY: t.clientY, pointerId: t.identifier, cancelable: e.cancelable, preventDefault: function () { e.preventDefault(); } });
      }, { passive: false, capture: true });
      document.addEventListener('touchend', function (e) {
        var t = e.changedTouches && e.changedTouches[0];
        onPointerUp({ pointerId: t ? t.identifier : (press ? press.pointerId : 1) });
      }, { capture: true });
      document.addEventListener('touchcancel', function (e) {
        var t = e.changedTouches && e.changedTouches[0];
        onPointerUp({ pointerId: t ? t.identifier : (press ? press.pointerId : 1) });
      }, { capture: true });
    }

    bindPress($('rotCcw'), function () { applyTransform('ccw'); });
    bindPress($('rotCw'), function () { applyTransform('cw'); });
    bindPress($('flipH'), function () { applyTransform('flipH'); });
    bindPress($('flipV'), function () { applyTransform('flipV'); });
    bindPress($('hintBtn'), openHintPicker);

    window.addEventListener('keydown', onHotkey);
    window.addEventListener('wheel', onGameWheel, { passive: false });
    window.addEventListener('mousedown', onAuxMouseDown, true);
    window.addEventListener('auxclick', onAuxClick, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('mouseup', onAuxMouseUp, true);

    $('targetBtn').addEventListener('click', openDateSheet);
    $('profileBtn').addEventListener('click', openProfile);
    $('ratingChip').addEventListener('click', openRating);
    $('menuBtn').addEventListener('click', openMenu);
    $('resetBtn').addEventListener('click', function () {
      var locked = state.pieces.filter(function (p) { return p.locked; }).length;
      resetPuzzle(true);
      renderAll();
      if (locked) toast('Подсказанные детали остались на поле');
    });
    if ($('updateInstall')) $('updateInstall').addEventListener('click', installUpdate);
    if ($('updateDismiss')) $('updateDismiss').addEventListener('click', function () {
      if (updateDownload.status === 'available' && updateInfo) {
        try { localStorage.setItem('pazl.updateDismissed', String(updateInfo.versionCode)); } catch (e) {}
      }
      updateBarDismissed = true;
      els.updateBar.hidden = true;
    });

    els.modal.addEventListener('click', function (e) {
      var closer = e.target.closest('[data-close]');
      if (closer) { closeModal(); return; }
      var nav = e.target.closest('[data-sheet-nav]');
      if (nav) {
        state.sheetMonth += parseInt(nav.dataset.sheetNav, 10);
        if (state.sheetMonth < 0) { state.sheetMonth = 11; state.sheetYear--; }
        if (state.sheetMonth > 11) { state.sheetMonth = 0; state.sheetYear++; }
        renderDateSheet();
        return;
      }
      var day = e.target.closest('[data-date]');
      if (day) {
        setTarget(targetFromISO(day.dataset.date));
        closeModal();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
    });

    var resizeTimer = null;
    function onResize() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { layout(); renderStatus(); }, 80);
    }
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { layout(); renderStatus(); });
      ro.observe(els.boardwrap);
    }
    window.addEventListener('orientationchange', function () { setTimeout(onResize, 250); });

    var dismiss = $('rotateDismiss');
    if (dismiss) dismiss.addEventListener('click', function () {
      els.rotateHint.classList.remove('show');
      try { localStorage.setItem('pazl.rotateDismissed', '1'); } catch (e) {}
    });
  }

  /* ---------------- старт ---------------- */
  function init() {
    state.localSolved = loadLocalSolved();
    state.localHints = loadLocalHints();
    buildBoard();
    state.pieces = D.PIECE_DEFS.map(function (def) {
      return { id: def.id, def: def, rot: 0, flipped: false, placed: null, locked: false, z: 0 };
    });
    state.target = targetFromDate(mskNow());
    state.hints = getLocalHints(state.target);
    paintTargets();
    bindEvents();
    layout();
    setTimeout(layout, 80);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { setTimeout(layout, 30); });
    renderAll();

    var cachedMe = API.me;
    if (cachedMe) applyMe(cachedMe);

    var bootRec = state.target.dateISO ? solvedRecord(state.target.dateISO) : null;
    if (!cachedMe && bootRec && bootRec.solved) {
      showSolvedDate(state.target.dateISO);
    }

    if (window.PazlNative) document.body.classList.add('native');

    var dismissed = false;
    try { dismissed = localStorage.getItem('pazl.rotateDismissed') === '1'; } catch (e) {}
    if (!dismissed && els.rotateHint) els.rotateHint.classList.add('show');

    checkDownloadedUpdate();

    API.onSync = function (me) {
      if (me) applyMe(me);
      else renderAll();
    };
    API.onSolveSynced = function (entry, res) {
      var rec = state.localSolved[entry.date];
      if (rec) {
        rec.pending = false;
        rec.rejected = false;
        rec.synced = true;
        if (res && typeof res.score === 'number') rec.score = res.score;
        saveLocalSolved();
      }
      renderAll();
    };
    API.onSolveDuplicate = function (entry) {
      var rec = state.localSolved[entry.date];
      if (rec) {
        rec.pending = false;
        rec.rejected = false;
        rec.synced = true;
        saveLocalSolved();
      }
      API.refresh().then(function (me) { applyMe(me); }).catch(function () {});
      renderAll();
    };
    API.onSolveRejected = function (entry) {
      var rec = state.localSolved[entry.date];
      if (rec) {
        rec.pending = false;
        rec.rejected = true;
        saveLocalSolved();
      }
      renderAll();
    };

    API.init().then(function (me) {
      applyMe(me);
      renderAll();
      checkUpdate();
    }).catch(function (err) {
      API.online = false;
      try { console.log('API init failed: ' + (err && err.message) + ' native=' + API.isNative + ' bridge=' + !!(window.PazlNative && window.PazlNative.apiRequest)); } catch (e) {}
      if (API.me) applyMe(API.me);
      else renderAll();
      checkUpdate();

      var retryTimer = null;
      function retryApi() {
        if (API.online) return;
        if (retryTimer) return;
        retryTimer = setTimeout(function () { retryTimer = null; }, 15000);
        API.init().then(function (me) {
          applyMe(me);
          renderAll();
          checkUpdate();
        }).catch(function () {});
      }
      window.addEventListener('online', retryApi);
      setInterval(retryApi, 20000);
    });

    var lastMonth = currentMonth();
    setInterval(function () {
      var m = currentMonth();
      if (m === lastMonth) return;
      lastMonth = m;
      API.refresh().then(function (me) { applyMe(me); }).catch(function () { renderAll(); });
    }, 30000);

    // инструменты для отладки и тестов (только с ?debug=1)
    if (/[?&]debug=1/.test(location.search)) {
      window.PazlGame = {
        state: state,
        cells: function (id) { var p = findPiece(id); return p ? pieceCells(p) : null; },
        setTargetISO: function (iso) { setTarget(targetFromISO(iso)); },
        solveAll: function (showWin) {
          return ensureSolution().then(function (map) {
            if (!map) return false;
            state.pieces.forEach(function (p) {
              var t = map[p.id];
              if (!t) return;
              p.rot = t.rot; p.flipped = t.flipped; p.placed = { r: t.r, c: t.c };
            });
            state.solved = false;
            renderAll();
            if (showWin) checkWin();
            return true;
          });
        },
        placeSome: function (count) {
          return ensureSolution().then(function (map) {
            var ids = Object.keys(map).slice(0, count);
            state.pieces.forEach(function (p) {
              if (ids.indexOf(p.id) === -1) return;
              var t = map[p.id];
              p.rot = t.rot; p.flipped = t.flipped; p.placed = { r: t.r, c: t.c };
            });
            renderAll();
            return true;
          });
        },
        reset: function () { resetPuzzle(false); }
      };
    }
  }

  function safeInit() {
    try { init(); }
    catch (err) {
      reportJsError(err && err.message, err && err.stack);
      document.body.innerHTML = '<div style="padding:24px;color:#fff;font:13px/1.5 sans-serif">Не удалось запустить игру.<br><br>' + String(err && err.message) + '<br><br>Ошибка отправлена разработчику.</div>';
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeInit);
  else safeInit();
})();
