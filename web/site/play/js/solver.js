/* Решатель «Календаря-пазла». Поле 5×10, 8 фигур, повороты и отражения.
 * Тот же алгоритм, что и в исходной игре: перебор с опорой на первую
 * свободную клетку и отсечением по связным областям. */
(function (global) {
  'use strict';

  var ROWS = 5, COLS = 10, N = ROWS * COLS;

  function normalizeCells(cells) {
    var minR = Infinity, minC = Infinity, i;
    for (i = 0; i < cells.length; i++) {
      if (cells[i][0] < minR) minR = cells[i][0];
      if (cells[i][1] < minC) minC = cells[i][1];
    }
    var out = [];
    for (i = 0; i < cells.length; i++) out.push([cells[i][0] - minR, cells[i][1] - minC]);
    out.sort(function (a, b) { return (a[0] - b[0]) || (a[1] - b[1]); });
    return out;
  }

  function rotateCells(cells) {
    var out = [];
    for (var i = 0; i < cells.length; i++) out.push([cells[i][1], -cells[i][0]]);
    return out;
  }

  function flipCells(cells) {
    var out = [];
    for (var i = 0; i < cells.length; i++) out.push([cells[i][0], -cells[i][1]]);
    return out;
  }

  function keyOf(cells) {
    var parts = [];
    for (var i = 0; i < cells.length; i++) parts.push(cells[i][0] + ',' + cells[i][1]);
    return parts.join(';');
  }

  function computeOrientations(baseCells) {
    var seen = Object.create(null), result = [];
    for (var f = 0; f < 2; f++) {
      var s = baseCells.map(function (x) { return x.slice(); });
      if (f === 1) s = flipCells(s);
      for (var rot = 0; rot < 4; rot++) {
        var norm = normalizeCells(s);
        var key = keyOf(norm);
        if (!seen[key]) {
          seen[key] = true;
          result.push(norm);
        }
        s = rotateCells(s);
      }
    }
    return result;
  }

  function transformCells(baseCells, rot, flipped) {
    var s = baseCells.map(function (x) { return x.slice(); });
    if (flipped) s = flipCells(s);
    for (var i = 0; i < rot; i++) s = rotateCells(s);
    return normalizeCells(s);
  }

  function findOrientation(def, normCells) {
    var target = keyOf(normalizeCells(normCells));
    for (var rot = 0; rot < 4; rot++) {
      for (var fl = 0; fl < 2; fl++) {
        if (keyOf(transformCells(def.cells, rot, !!fl)) === target) {
          return { rot: rot, flipped: !!fl };
        }
      }
    }
    return null;
  }

  /**
   * @param {Array<[number,number]>} targetCells
   * @param {Array<{id:string,cells:Array}>} defs
   * @param {{maxNodes?:number, prune?:boolean}} [opts]
   */
  function solve(targetCells, defs, opts) {
    opts = opts || {};
    var usePrune = opts.prune !== false;
    var maxNodes = opts.maxNodes || 6000000;
    var started = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var blocked = Object.create(null);
    for (var t = 0; t < targetCells.length; t++) {
      blocked[targetCells[t][0] * COLS + targetCells[t][1]] = true;
    }
    var orientations = defs.map(function (p) { return computeOrientations(p.cells); });
    var grid = new Int8Array(N);
    for (var i = 0; i < N; i++) grid[i] = -1;
    var used = [];
    for (var ui = 0; ui < defs.length; ui++) used.push(false);
    var placements = [];
    var nodes = 0;
    var exceeded = false;

    function firstEmpty() {
      for (var k = 0; k < N; k++) {
        if (!blocked[k] && grid[k] === -1) return k;
      }
      return -1;
    }

    function componentsOk() {
      var remaining = [];
      var i;
      for (i = 0; i < N; i++) {
        if (!blocked[i] && grid[i] === -1) remaining.push(i);
      }
      if (!remaining.length) return true;
      var minPiece = Infinity;
      for (i = 0; i < defs.length; i++) {
        if (!used[i] && defs[i].cells.length < minPiece) minPiece = defs[i].cells.length;
      }
      if (minPiece === Infinity) return remaining.length === 0;
      var seen = Object.create(null);
      for (i = 0; i < remaining.length; i++) seen[remaining[i]] = true;
      for (i = 0; i < remaining.length; i++) {
        var start = remaining[i];
        if (!seen[start]) continue;
        var size = 0, stack = [start];
        delete seen[start];
        while (stack.length) {
          var cur = stack.pop();
          size++;
          var r = (cur / COLS) | 0, c = cur % COLS;
          var neighbours = [];
          if (r > 0) neighbours.push(cur - COLS);
          if (r < ROWS - 1) neighbours.push(cur + COLS);
          if (c > 0) neighbours.push(cur - 1);
          if (c < COLS - 1) neighbours.push(cur + 1);
          for (var j = 0; j < neighbours.length; j++) {
            var nb = neighbours[j];
            if (seen[nb]) { delete seen[nb]; stack.push(nb); }
          }
        }
        if (size < minPiece) return false;
      }
      return true;
    }

    function backtrack() {
      if (exceeded) return false;
      nodes++;
      if (nodes > maxNodes) { exceeded = true; return false; }
      var cell = firstEmpty();
      if (cell === -1) return true;
      var r = (cell / COLS) | 0, c = cell % COLS;

      for (var pi = 0; pi < defs.length; pi++) {
        if (used[pi]) continue;
        var oris = orientations[pi];
        for (var oi = 0; oi < oris.length; oi++) {
          var cells = oris[oi];
          for (var k = 0; k < cells.length; k++) {
            var baseR = r - cells[k][0], baseC = c - cells[k][1];
            var ok = true;
            var placedIdx = [];
            for (var q = 0; q < cells.length; q++) {
              var rr = baseR + cells[q][0], cc = baseC + cells[q][1];
              if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) { ok = false; break; }
              var idx = rr * COLS + cc;
              if (blocked[idx] || grid[idx] !== -1) { ok = false; break; }
              placedIdx.push(idx);
            }
            if (!ok) continue;
            for (var a = 0; a < placedIdx.length; a++) grid[placedIdx[a]] = pi;
            used[pi] = true;
            placements.push({ piece: pi, cells: placedIdx.slice() });
            if ((!usePrune || componentsOk()) && backtrack()) return true;
            for (var b = 0; b < placedIdx.length; b++) grid[placedIdx[b]] = -1;
            used[pi] = false;
            placements.pop();
            if (exceeded) return false;
          }
        }
      }
      return false;
    }

    var found = backtrack();
    var elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
    return {
      found: found,
      exceeded: exceeded,
      nodes: nodes,
      ms: Math.round(elapsed),
      placements: found ? placements.map(function (pl) {
        return {
          pieceIndex: pl.piece,
          pieceId: defs[pl.piece].id,
          cells: pl.cells.map(function (idx) { return [(idx / COLS) | 0, idx % COLS]; })
        };
      }) : null
    };
  }

  global.PazlSolver = {
    ROWS: ROWS, COLS: COLS, N: N,
    normalizeCells: normalizeCells,
    rotateCells: rotateCells,
    flipCells: flipCells,
    computeOrientations: computeOrientations,
    transformCells: transformCells,
    findOrientation: findOrientation,
    solve: solve
  };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined' && module.exports) module.exports = global.PazlSolver;
