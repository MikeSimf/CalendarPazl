/* Solver for the "Eternal Calendar" polyomino puzzle.
 * Works in the browser (window.Solver) and in Node (module.exports).
 *
 * Board is 5 rows x 10 cols = 50 cells. Pieces must cover every cell
 * EXCEPT the 3 target cells (day, month, weekday). Pieces may be rotated
 * and flipped, must not overlap, and must stay inside the board.
 */
(function (global) {
  'use strict';

  const ROWS = 5, COLS = 10, N = ROWS * COLS;

  function normalizeCells(cells) {
    let minR = Infinity, minC = Infinity;
    for (const [r, c] of cells) { if (r < minR) minR = r; if (c < minC) minC = c; }
    const out = cells.map(([r, c]) => [r - minR, c - minC]);
    out.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    return out;
  }

  // rotate 90° clockwise: (r, c) -> (c, -r)
  function rotateCells(cells) { return cells.map(([r, c]) => [c, -r]); }
  // mirror horizontally: (r, c) -> (r, -c)
  function flipCells(cells) { return cells.map(([r, c]) => [r, -c]); }

  // All distinct orientations (up to 8: 4 rotations x 2 reflections), normalized.
  function computeOrientations(baseCells) {
    const seen = new Set();
    const result = [];
    for (let f = 0; f < 2; f++) {
      let s = baseCells.map(x => x.slice());
      if (f === 1) s = flipCells(s);
      for (let rot = 0; rot < 4; rot++) {
        const norm = normalizeCells(s);
        const key = norm.map(p => p.join(',')).join(';');
        if (!seen.has(key)) { seen.add(key); result.push(norm); }
        s = rotateCells(s);
      }
    }
    return result;
  }

  // Cells of a piece after `rot` quarter-turns and optional mirror.
  function transformCells(baseCells, rot, flipped) {
    let s = baseCells.map(x => x.slice());
    if (flipped) s = flipCells(s);
    for (let i = 0; i < rot; i++) s = rotateCells(s);
    return normalizeCells(s);
  }

  /**
   * Solve the puzzle.
   * @param {Array<[number,number]>} targetCells cells that must stay uncovered
   * @param {Array<{id:string, cells:Array<[number,number]>}>} pieceDefs
   * @returns {{found:boolean, exceeded:boolean, nodes:number,
   *            placements:Array<{pieceId:string, cells:Array<[number,number]>}>|null}}
   */
  function solvePuzzle(targetCells, pieceDefs, opts) {
    opts = opts || {};
    const usePrune = opts.prune !== false;
    const blocked = new Set(targetCells.map(([r, c]) => r * COLS + c));
    const orientations = pieceDefs.map(p => computeOrientations(p.cells));
    const grid = new Int8Array(N).fill(-1);
    const used = new Array(pieceDefs.length).fill(false);
    const placements = [];
    let nodes = 0;
    const NODE_CAP = 6000000;
    let exceeded = false;

    function firstEmpty() {
      for (let i = 0; i < N; i++) {
        if (!blocked.has(i) && grid[i] === -1) return i;
      }
      return -1;
    }

    // Connected components of still-empty cells; prune if any component is
    // smaller than the smallest remaining piece (it could never be covered).
    function componentOk() {
      // build a quick size map of empty regions via flood fill
      const remaining = [];
      for (let i = 0; i < N; i++) if (!blocked.has(i) && grid[i] === -1) remaining.push(i);
      if (remaining.length === 0) return true;
      let minPiece = Infinity;
      for (let pi = 0; pi < pieceDefs.length; pi++) {
        if (!used[pi] && pieceDefs[pi].cells.length < minPiece) minPiece = pieceDefs[pi].cells.length;
      }
      if (minPiece === Infinity) return remaining.length === 0;
      const seen = new Set(remaining);
      for (const start of remaining) {
        if (!seen.has(start)) continue;
        let size = 0;
        const stack = [start];
        seen.delete(start);
        while (stack.length) {
          const cur = stack.pop();
          size++;
          const r = Math.floor(cur / COLS), c = cur % COLS;
          const neigh = [
            r > 0 ? cur - COLS : -1,
            r < ROWS - 1 ? cur + COLS : -1,
            c > 0 ? cur - 1 : -1,
            c < COLS - 1 ? cur + 1 : -1,
          ];
          for (const nb of neigh) {
            if (nb >= 0 && seen.has(nb)) { seen.delete(nb); stack.push(nb); }
          }
        }
        if (size < minPiece) return false;
      }
      return true;
    }

    function backtrack() {
      if (exceeded) return false;
      if (++nodes > NODE_CAP) { exceeded = true; return false; }
      const cell = firstEmpty();
      if (cell === -1) return true; // every non-target cell covered
      const r = Math.floor(cell / COLS), c = cell % COLS;

      for (let pi = 0; pi < pieceDefs.length; pi++) {
        if (used[pi]) continue;
        const oris = orientations[pi];
        for (let oi = 0; oi < oris.length; oi++) {
          const cells = oris[oi];
          for (let k = 0; k < cells.length; k++) {
            const [dr, dc] = cells[k];
            const baseR = r - dr, baseC = c - dc;
            let ok = true;
            const placedIdx = [];
            for (const [pr, pc] of cells) {
              const rr = baseR + pr, cc = baseC + pc;
              if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) { ok = false; break; }
              const idx = rr * COLS + cc;
              if (blocked.has(idx) || grid[idx] !== -1) { ok = false; break; }
              placedIdx.push(idx);
            }
            if (!ok) continue;
            for (const idx of placedIdx) grid[idx] = pi;
            used[pi] = true;
            placements.push({ piece: pi, cells: placedIdx.slice() });
            if ((!usePrune || componentOk()) && backtrack()) return true;
            for (const idx of placedIdx) grid[idx] = -1;
            used[pi] = false;
            placements.pop();
            if (exceeded) return false;
          }
        }
      }
      return false;
    }

    const found = backtrack();
    return {
      found,
      exceeded,
      nodes,
      placements: found
        ? placements.map(pl => ({
            pieceId: pieceDefs[pl.piece].id,
            cells: pl.cells.map(i => [Math.floor(i / COLS), i % COLS]),
          }))
        : null,
    };
  }

  const Solver = {
    ROWS, COLS, N,
    normalizeCells, rotateCells, flipCells,
    computeOrientations, transformCells, solvePuzzle,
  };

  global.Solver = Solver;
  if (typeof module !== 'undefined' && module.exports) module.exports = Solver;
})(typeof window !== 'undefined' ? window : globalThis);
