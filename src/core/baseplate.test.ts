import { describe, expect, it } from 'vitest';
import { baseplatePieces, baseplatePrintList, pieceLabel, pieceSizeMm, splitAxis } from './baseplate';
import { VANITY_SPACE } from './defaults';
import type { SpaceSpec } from './types';

const space = (o: Partial<SpaceSpec>): SpaceSpec => ({ ...VANITY_SPACE, ...o });
const plate = { bedMm: 256, fillLeftover: true };

describe('splitAxis', () => {
  it('keeps one piece when cells and margins fit the bed', () => {
    expect(splitAxis(6, 0, 0, 256)).toEqual([6]);
    expect(splitAxis(5, 20, 20, 256)).toEqual([5]);
  });

  it('uses the fewest pieces and splits evenly', () => {
    expect(splitAxis(18, 2, 2, 256)).toEqual([6, 6, 6]);
    expect(splitAxis(7, 0, 0, 256)).toEqual([4, 3]);
  });

  it('splits when the margin pushes a full piece past the bed', () => {
    // 6 cells are 252 mm; with 18 mm of margin that is 270 mm.
    expect(splitAxis(6, 0, 18, 256)).toEqual([3, 3]);
  });

  it('gives an edge piece fewer cells when its margin leaves less room', () => {
    // The last piece holds 5 cells beside its 30 mm margin, the others 6.
    expect(splitAxis(17, 0, 30, 256)).toEqual([6, 6, 5]);
  });

  it('never makes a piece longer than the bed', () => {
    for (let cells = 1; cells <= 40; cells++) {
      for (const [a, b] of [[0, 0], [41, 0], [0, 41], [20, 21]] as const) {
        for (const bed of [84, 180, 256, 350]) {
          const counts = splitAxis(cells, a, b, bed);
          expect(counts.reduce((n, c) => n + c, 0)).toBe(cells);
          counts.forEach((c, i) => {
            expect(c).toBeGreaterThan(0);
            const len = c * 42 + (i === 0 ? a : 0) + (i === counts.length - 1 ? b : 0);
            expect(len, `${cells} cells, margins ${a}/${b}, bed ${bed}`).toBeLessThanOrEqual(bed);
          });
        }
      }
    }
  });

  it('rejects a bed too small for one cell and its margin', () => {
    expect(() => splitAxis(3, 0, 0, 60)).toThrow(/at least 84 mm/);
  });
});

describe('baseplatePieces', () => {
  /** Total margin on each side of the whole plate. */
  const margins = (s: SpaceSpec) => {
    const pieces = baseplatePieces(s, plate);
    const max = (k: 'padLeft' | 'padRight' | 'padFront' | 'padBack') => Math.max(...pieces.map((p) => p[k]));
    return { left: max('padLeft'), right: max('padRight'), front: max('padFront'), back: max('padBack') };
  };

  it('puts the leftover where the bias says: split evenly or all on one side', () => {
    // The vanity has 4 mm spare in width and 18 mm in depth.
    expect(margins(space({ alignX: 'center', alignY: 'center' }))).toEqual({ left: 2, right: 2, front: 9, back: 9 });
    expect(margins(space({ alignX: 'start', alignY: 'start' }))).toEqual({ left: 0, right: 4, front: 0, back: 18 });
    expect(margins(space({ alignX: 'end', alignY: 'end' }))).toEqual({ left: 4, right: 0, front: 18, back: 0 });
  });

  it('covers the vanity exactly with six pieces that each fit the bed', () => {
    const pieces = baseplatePieces(VANITY_SPACE, plate);
    expect(pieces).toHaveLength(6);
    let area = 0;
    for (const p of pieces) {
      const { width, depth } = pieceSizeMm(p);
      expect(width).toBeLessThanOrEqual(256);
      expect(depth).toBeLessThanOrEqual(256);
      area += width * depth;
    }
    expect(area).toBeCloseTo(760 * 270, 6);
    expect(pieces.reduce((n, p) => n + p.cols * p.rows, 0)).toBe(18 * 6);
  });

  it('only gives margin to the pieces on the outside', () => {
    const pieces = baseplatePieces(VANITY_SPACE, plate);
    for (const p of pieces) {
      expect(p.padLeft > 0).toBe(p.col === 0);
      expect(p.padRight > 0).toBe(p.col + p.cols === 18);
      expect(p.padFront).toBe(0);
      expect(p.padBack > 0).toBe(p.row + p.rows === 6);
    }
  });

  it('covers only the grid when leftover is not filled', () => {
    const pieces = baseplatePieces(VANITY_SPACE, { bedMm: 256, fillLeftover: false });
    // Without the 18 mm back margin the 6 rows fit the bed in one piece.
    expect(pieces).toHaveLength(3);
    for (const p of pieces) expect(pieceSizeMm(p)).toEqual({ width: 252, depth: 252 });
  });

  it('has no pieces for a space smaller than one cell', () => {
    expect(baseplatePieces(space({ widthMm: 30 }), plate)).toEqual([]);
  });

  it('keeps margins free of float noise', () => {
    const pieces = baseplatePieces(space({ widthMm: 100.3, depthMm: 50, alignX: 'center' }), plate);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.padLeft).toBe(8.15);
    expect(pieces[0]!.padRight).toBe(8.15);
    expect(pieceSizeMm(pieces[0]!)).toEqual({ width: 100.3, depth: 50 });
  });
});

describe('baseplatePrintList', () => {
  it('counts pieces that are the same print after half a turn as one', () => {
    const list = baseplatePrintList(baseplatePieces(VANITY_SPACE, plate));
    // Front row: the two ends are one shape turned round, plus the plain middle.
    // Back row: the ends mirror each other, so they stay separate.
    expect(list.map((e) => e.count).sort()).toEqual([1, 1, 1, 1, 2]);
    expect(list.reduce((n, e) => n + e.count, 0)).toBe(6);
  });

  it('counts identical pieces together', () => {
    const list = baseplatePrintList(baseplatePieces(space({ widthMm: 756, depthMm: 252 }), plate));
    expect(list).toHaveLength(1);
    expect(list[0]!.count).toBe(3);
    expect(pieceLabel(list[0]!.piece)).toBe('6x6 cells');
  });

  it('names the margins of a piece', () => {
    const back = baseplatePieces(VANITY_SPACE, plate).find((p) => p.col === 0 && p.padBack > 0)!;
    expect(pieceLabel(back)).toBe('6x3 cells, 2 mm left, 18 mm back');
  });
});
