/* Piece definitions for the "Eternal Calendar" puzzle.
 *
 * Shapes were extracted exactly from the printed solution on the box cover
 * (example: 1 October, Tuesday). The board is 5x10; the 8 pieces together
 * cover 47 cells (every cell except the chosen day / month / weekday).
 * Seven pieces are hexominoes (6 cells) and the yellow one is a pentomino
 * (5 cells): 7*6 + 5 = 47.
 *
 * Each `cells` array lists [row, col] offsets, normalized to start at (0,0).
 * Pieces may be rotated and mirrored (flipped); the solver enumerates all
 * orientations.
 */
(function (global) {
  'use strict';

  const PIECE_DEFS = [
    { id: 'purple', name: 'Сиреневая', color: '#9b59b6',
      // tall bar (5) with a foot on the right, 4th row
      cells: [[0,0],[1,0],[2,0],[3,0],[4,0],[3,1]] },

    { id: 'red', name: 'Красная (МЭ)', color: '#e74c3c',
      // left-aligned staircase
      cells: [[0,0],[1,0],[1,1],[2,0],[2,1],[2,2]] },

    { id: 'orange', name: 'Оранжевая', color: '#e67e22',
      // arch that wraps around the open day cell
      cells: [[0,0],[0,1],[0,3],[1,1],[1,2],[1,3]] },

    { id: 'yellow', name: 'Жёлтая', color: '#f1c40f',
      // P-pentomino (2x2 block + one on top)
      cells: [[0,0],[0,1],[0,2],[1,0],[1,1]] },

    { id: 'teal', name: 'Бирюзовая', color: '#16a085',
      // vertical zig-zag
      cells: [[0,0],[0,1],[1,1],[2,0],[2,1],[3,1]] },

    { id: 'blue', name: 'Синяя (QR)', color: '#2980b9',
      // 4-bar with two cells above its right end
      cells: [[0,2],[0,3],[1,0],[1,1],[1,2],[1,3]] },

    { id: 'green', name: 'Зелёная', color: '#27ae60',
      // 5-bar with one cell above its right end
      cells: [[0,4],[1,0],[1,1],[1,2],[1,3],[1,4]] },

    { id: 'pink', name: 'Розовая', color: '#e91e63',
      // 3-bar with a zig-zag tail
      cells: [[0,0],[0,1],[0,2],[1,1],[2,1],[2,2]] },
  ];

  global.PIECE_DEFS = PIECE_DEFS;
  if (typeof module !== 'undefined' && module.exports) module.exports = { PIECE_DEFS };
})(typeof window !== 'undefined' ? window : globalThis);
