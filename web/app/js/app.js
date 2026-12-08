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
  function isoDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayISO() { return isoDate(new Date()); }
  function currentMonth() { var n = new Date(); return n.getFullYear() + '-' + pad2(n.getMonth() + 1); }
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
    zCounter: 0,
    settings: { confirmHint: true }
  };

  var cellEls = [];
  var press = null;
  var CHECK_SVG = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
  var LOCK_SVG = '<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  var solutionCache = {};
  var modalResolve = null;
  var updateInfo = null;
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
    return iso ? state.monthDays[iso] : null;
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
        (state.hints ? ' · подсказок ' + state.hints : '');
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

    var me = API.me;
    els.ratingValue.textContent = me ? me.rating : '—';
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
      d.piece.z = ++state.zCounter;
      haptic('light');
    } else {
      d.piece.placed = null;
      d.piece.z = 0;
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

  function applyTransform(kind) {
    if (state.solved) return;
    var p = state.drag ? state.drag.piece : findPiece(state.selected);
    if (!p) { toast('Сначала выберите деталь'); return; }
    if (p.locked) { toast('Деталь закреплена подсказкой'); return; }
    if (kind === 'flipH') p.flipped = !p.flipped;
    else if (kind === 'flipV') { p.flipped = !p.flipped; p.rot = (p.rot + 2) % 4; }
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

  /* ---------------- события указателя ---------------- */
  function startPress(e, el) {
    var p = findPiece(el.dataset.piece);
    if (!p) return;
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
    if (state.drag) { endDrag(); return; }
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
      : 'Свободная комбинация: подсказка не влияет на рейтинг.';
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
      if (!map) { toast('Не удалось найти решение для этой комбинации', true); return; }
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
            o.z = 0;
            removed.push(o.def.name);
            break;
          }
        }
      });

      p.rot = t.rot;
      p.flipped = t.flipped;
      p.placed = { r: t.r, c: t.c };
      p.locked = true;
      p.z = ++state.zCounter;
      state.hints++;
      state.selected = p.id;
      haptic('heavy');

      if (isRatingTarget()) {
        API.hint(state.target.dateISO).then(function (res) {
          if (res && res.hints && res.hints > state.hints) {
            state.hints = res.hints;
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
    p.z = 0;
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
    var total = API.me ? API.me.rating : 0;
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
      '<div class="win-actions">' +
      '<button class="btn primary" id="winNext">Ещё дата</button>' +
      '<button class="btn ghost" data-close>Закрыть</button>' +
      '</div></div>';
    openModal(html, 'win-modal');
    var next = document.getElementById('winNext');
    if (next) next.onclick = function () { closeModal(); openDateSheet(); };
  }

  function setWinStatus(text, kind) {
    var el = document.getElementById('winStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'win-status' + (kind ? ' ' + kind : '');
  }

  function submitResult() {
    var t = state.target;
    if (!isRatingTarget()) {
      setWinStatus('Свободная комбинация — рейтинг за неё не начисляется', 'ok');
      return;
    }
    var existing = solvedRecord(t.dateISO);
    if (existing && existing.solved) {
      setWinStatus('Этот день уже был собран — рейтинг не изменился', 'ok');
      return;
    }
    var seconds = Math.round((Date.now() - state.startedAt) / 1000);
    API.solve(t.dateISO, state.hints, seconds).then(function (res) {
      if (res.queued) {
        setWinStatus('Нет связи. Результат отправится, когда появится интернет.', '');
        return;
      }
      state.monthDays[t.dateISO] = {
        date: t.dateISO, hints: state.hints, score: res.score, solved: true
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
        state.monthDays[t.dateISO] = { date: t.dateISO, hints: state.hints, score: 0, solved: true };
        setWinStatus('Этот день уже был собран ранее — рейтинг не изменился', 'ok');
        renderAll();
      } else {
        setWinStatus('Не удалось сохранить: ' + err.message, 'err');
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
  }

  function openDateSheet() {
    var now = new Date();
    var y = now.getFullYear(), m = now.getMonth();
    var first = new Date(y, m, 1);
    var offset = (first.getDay() + 6) % 7;
    var dim = new Date(y, m + 1, 0).getDate();
    var today = todayISO();
    var cal = '';
    var i;
    for (i = 0; i < offset; i++) cal += '<span class="cal-day muted"></span>';
    for (var d = 1; d <= dim; d++) {
      var iso = y + '-' + pad2(m + 1) + '-' + pad2(d);
      var rec = solvedRecord(iso);
      var cls = 'cal-day';
      if (iso === today) cls += ' today';
      if (iso === state.target.dateISO) cls += ' selected';
      if (rec && rec.solved) cls += ' solved';
      if (iso > today) cls += ' future';
      cal += '<button class="' + cls + '" data-date="' + iso + '"><span>' + d + '</span>' +
        (rec && rec.solved ? '<i class="sc">' + rec.score + '</i>' : '') + '</button>';
    }

    var dayOpts = '', monOpts = '', wdOpts = '';
    for (i = 1; i <= 31; i++) {
      dayOpts += '<option value="' + i + '"' + (i === state.target.day ? ' selected' : '') + '>' + i + '</option>';
    }
    for (i = 0; i < 12; i++) {
      monOpts += '<option value="' + i + '"' + (i === state.target.month ? ' selected' : '') + '>' + MONTHS_NOM[i] + '</option>';
    }
    for (i = 0; i < 7; i++) {
      wdOpts += '<option value="' + i + '"' + (i === state.target.weekday ? ' selected' : '') + '>' + WEEKDAYS_FULL[i] + '</option>';
    }

    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Целевая дата</h2>' +
      '<p class="sub">Выберите день декабря или соберите любую комбинацию числа, месяца и дня недели.</p>' +
      '<div class="sheet-grid"><div>' +
      '<div class="cal-head"><span class="cal-month">' + MONTHS_NOM[m] + ' ' + y + '</span>' +
      '<button class="btn ghost" id="todayBtn" style="height:28px;padding:0 10px;font-size:10px">Сегодня</button></div>' +
      '<div class="cal-week"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div>' +
      '<div class="cal-grid">' + cal + '</div>' +
      '<div class="cal-legend"><span><i></i>собрано</span><span>число под датой — результат дня</span></div>' +
      '</div><div class="free-box">' +
      '<h3>Любая комбинация</h3>' +
      '<p class="free-note">Можно собрать даже несуществующую дату, например 31 февраля. Такая комбинация не участвует в рейтинге.</p>' +
      '<div class="three">' +
      '<div class="field"><label>Число</label><select id="freeDay">' + dayOpts + '</select></div>' +
      '<div class="field"><label>Месяц</label><select id="freeMonth">' + monOpts + '</select></div>' +
      '<div class="field"><label>День</label><select id="freeWeekday">' + wdOpts + '</select></div>' +
      '</div>' +
      '<button class="btn primary wide" id="freeApply">Собрать эту комбинацию</button>' +
      '<p class="free-note">Рейтинг: 1000 за день минус 100 за каждую подсказку. Один день — один раз.</p>' +
      '</div></div>';
    openModal(html, 'date-modal');

    var todayBtn = document.getElementById('todayBtn');
    if (todayBtn) todayBtn.onclick = function () {
      setTarget(targetFromDate(new Date()));
      closeModal();
    };
    var apply = document.getElementById('freeApply');
    if (apply) apply.onclick = function () {
      var day = +document.getElementById('freeDay').value;
      var month = +document.getElementById('freeMonth').value;
      var weekday = +document.getElementById('freeWeekday').value;
      setTarget({ day: day, month: month, weekday: weekday, dateISO: null, real: false });
      closeModal();
      toast('Свободная комбинация · без рейтинга');
    };
  }

  function openProfile() {
    var me = API.me;
    var player = API.player || { code: 'player', name: 'player', display_name: null };
    var name = player.display_name || '';
    var initial = (player.display_name || player.code || 'P').slice(0, 1).toUpperCase();
    var rating = me ? me.rating : 0;
    var solved = me ? me.solved_days : 0;
    var rank = me && me.rank ? '#' + me.rank : '—';
    var status = API.online ? 'Связь с сервером есть' : 'Нет связи с сервером — результат сохранится позже';

    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Профиль игрока</h2>' +
      '<p class="sub">' + status + '</p>' +
      '<div class="profile-top"><div class="profile-avatar">' + initial + '</div>' +
      '<div><div class="profile-code">' + player.code + '</div><div class="profile-sub">Имя привязано к этому устройству</div></div></div>' +
      '<div class="stat-row">' +
      '<div class="stat"><b>' + rating + '</b><span>за месяц</span></div>' +
      '<div class="stat"><b>' + solved + '</b><span>дней собрано</span></div>' +
      '<div class="stat"><b>' + rank + '</b><span>место</span></div>' +
      '</div>' +
      '<div class="profile-form"><div class="field"><label>Отображаемое имя</label>' +
      '<input type="text" id="profileName" maxlength="24" placeholder="' + player.code + '" value="' + escapeAttr(name) + '"></div>' +
      '<button class="btn primary" id="profileSave" style="height:36px">Сохранить</button></div>' +
      '<div class="hint-line"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>' +
      '<span>Если имя не задано, показывается сгенерированное ' + player.code + '. Рейтинг считается за календарный месяц: 1000 за собранный день минус 100 за каждую подсказку.</span></div>' +
      '<div class="modal-actions"><a class="btn ghost" href="https://pazl.imikea.ru/rating" target="_blank" rel="noopener">Рейтинг на сайте</a>' +
      '<button class="btn ghost" id="profileRetry">Обновить</button></div>';
    openModal(html, 'profile-modal');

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

  function openRules() {
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Как играть</h2>' +
      '<p class="sub">Вечный календарь: восемь деталей и поле 5×10.</p>' +
      '<div class="rules-list">' +
      rule(1, 'Выберите дату', 'Число, месяц и день недели остаются открытыми. Их клетки подсвечены на поле.') +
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
      '<a class="menu-item" href="https://pazl.imikea.ru/rating"><svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>Рейтинг игроков<i class="chev"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></i></a>' +
      download +
      (updateInfo ? '<button class="menu-item" data-menu="update"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v3h16v-3"/></svg>Обновить до ' + escapeAttr(updateInfo.version) + '<i class="chev"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></i></button>' : '') +
      '<button class="menu-item" data-menu="reset"><svg viewBox="0 0 24 24"><path d="M4 4v6h6"/><path d="M4.5 10a8 8 0 1 1 2 6"/></svg>Сбросить поле</button>' +
      '<button class="menu-item" data-menu="about"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>О приложении</button>' +
      '</div>' +
      '<p class="free-note" style="margin-top:14px">Календарь-пазл · ' + (API.isNative ? 'Android ' + (API.appVersion || '') : 'веб-версия') + '</p>';
    openModal(html, 'menu-modal');
    Array.prototype.forEach.call(els.modalCard.querySelectorAll('[data-menu]'), function (btn) {
      btn.onclick = function () {
        var act = btn.dataset.menu;
        if (act === 'rules') openRules();
        else if (act === 'reset') { closeModal(); resetPuzzle(); }
        else if (act === 'about') openAbout();
        else if (act === 'update') installUpdate();
      };
    });
  }

  function openAbout() {
    var html = '' +
      '<button class="modal-close" data-close aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<h2>Календарь-пазл</h2>' +
      '<p class="sub">Головоломка на каждый день. Восемь фигур, поле с числами, месяцами и днями недели.</p>' +
      '<div class="hint-line"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg><span>Версия ' + (API.appVersion || '1.0.0') + '. Сервер: pazl.imikea.ru. Исходный код: github.com/MikeSimf/CalendarPazl.</span></div>' +
      '<div class="modal-actions"><button class="btn primary" data-close>Закрыть</button></div>';
    openModal(html, 'about-modal');
  }

  function checkUpdate() {
    if (!API.isNative || !window.PazlNative || !window.PazlNative.versionCode) return;
    API.version().then(function (v) {
      if (!v || !v.versionCode) return;
      var local = 0;
      try { local = Number(window.PazlNative.versionCode()) || 0; } catch (e) {}
      if (Number(v.versionCode) > local) {
        updateInfo = v;
        var dismissed = null;
        try { dismissed = localStorage.getItem('pazl.updateDismissed'); } catch (e) {}
        if (dismissed !== String(v.versionCode)) showUpdateBar(v);
      }
    }).catch(function () {});
  }

  function showUpdateBar(v) {
    if (!els.updateBar) return;
    els.updateVersion.textContent = v.version || '';
    els.updateBar.hidden = false;
    var mb = $('menuBtn');
    if (mb) mb.classList.add('has-update');
  }

  function installUpdate() {
    if (!updateInfo || !updateInfo.url) return;
    if (window.PazlNative && window.PazlNative.openExternal) {
      try { window.PazlNative.openExternal(updateInfo.url); return; } catch (e) {}
    }
    location.href = updateInfo.url;
  }

  function escapeAttr(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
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
    state.pieces.forEach(function (p) {
      var t = map[p.id];
      if (!t) { p.placed = null; return; }
      p.rot = t.rot;
      p.flipped = !!t.flipped;
      p.placed = { r: t.r, c: t.c };
      p.locked = true;
      p.z = ++state.zCounter;
    });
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
    var rec = t.dateISO ? state.monthDays[t.dateISO] : null;
    state.hints = rec && rec.hints ? rec.hints : 0;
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
    state.monthDays = {};
    (me.days || []).forEach(function (d) { state.monthDays[d.date] = d; });
    if (me.player) API.player = me.player;
    var rec = state.target && state.target.dateISO ? state.monthDays[state.target.dateISO] : null;
    if (rec && rec.hints) state.hints = Math.max(state.hints, rec.hints);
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
    if (window.PointerEvent) {
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); fn(); });
    } else {
      el.addEventListener('touchstart', function (e) { e.preventDefault(); e.stopPropagation(); fn(); }, { passive: false });
    }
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

    $('targetBtn').addEventListener('click', openDateSheet);
    $('profileBtn').addEventListener('click', openProfile);
    $('ratingChip').addEventListener('click', openProfile);
    $('menuBtn').addEventListener('click', openMenu);
    $('resetBtn').addEventListener('click', function () {
      var locked = state.pieces.filter(function (p) { return p.locked; }).length;
      resetPuzzle(true);
      renderAll();
      if (locked) toast('Подсказанные детали остались на поле');
    });
    if ($('updateInstall')) $('updateInstall').addEventListener('click', installUpdate);
    if ($('updateDismiss')) $('updateDismiss').addEventListener('click', function () {
      if (updateInfo) { try { localStorage.setItem('pazl.updateDismissed', String(updateInfo.versionCode)); } catch (e) {} }
      els.updateBar.hidden = true;
    });

    els.modal.addEventListener('click', function (e) {
      var closer = e.target.closest('[data-close]');
      if (closer) { closeModal(); return; }
      var day = e.target.closest('[data-date]');
      if (day) {
        setTarget(targetFromISO(day.dataset.date));
        closeModal();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeModal(); return; }
      if (!els.modal.hidden) return;
      var k = e.key.toLowerCase();
      if (k === 'r') applyTransform(e.shiftKey ? 'ccw' : 'cw');
      else if (k === 'f' || k === 'а') applyTransform('flipH');
      else if (k === 'g' || k === 'п') applyTransform('flipV');
      else if (k === 'h' || k === 'р') openHintPicker();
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
    buildBoard();
    state.pieces = D.PIECE_DEFS.map(function (def) {
      return { id: def.id, def: def, rot: 0, flipped: false, placed: null, locked: false, z: 0 };
    });
    state.target = targetFromDate(new Date());
    paintTargets();
    bindEvents();
    layout();
    setTimeout(layout, 80);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { setTimeout(layout, 30); });
    renderAll();

    if (state.target.dateISO && getSavedSolution(state.target.dateISO)) {
      showSolvedDate(state.target.dateISO);
    }

    if (window.PazlNative) document.body.classList.add('native');

    var dismissed = false;
    try { dismissed = localStorage.getItem('pazl.rotateDismissed') === '1'; } catch (e) {}
    if (!dismissed && els.rotateHint) els.rotateHint.classList.add('show');

    API.init().then(function (me) {
      applyMe(me);
      renderAll();
      checkUpdate();
    }).catch(function () {
      API.online = false;
      renderAll();
      checkUpdate();
    });

    // инструменты для отладки и тестов (только с ?debug=1)
    if (/[?&]debug=1/.test(location.search)) {
      window.PazlGame = {
        state: state,
        setTargetISO: function (iso) { setTarget(targetFromISO(iso)); },
        setTargetCombo: function (day, month, weekday) {
          setTarget({ day: day, month: month, weekday: weekday, dateISO: null, real: false });
        },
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
