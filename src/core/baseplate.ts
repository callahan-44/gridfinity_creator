import { GRID_PITCH } from './constants';
import { spaceGrid } from './layout';
import type { BaseplateSpec, SpaceSpec } from './types';

/** Smallest print bed the splitter accepts: any edge piece of one cell plus its margin (under 42 mm) fits. */
export const MIN_BED_MM = 2 * GRID_PITCH;

export const DEFAULT_BASEPLATE: BaseplateSpec = { bedMm: 256, fillLeftover: true };

/**
 * One printable piece of the baseplate: a block of whole cells, plus a solid
 * margin on any side that faces leftover space.
 */
export interface BaseplatePiece {
  /** Grid cell of the piece's min corner, and its size in cells. */
  col: number;
  row: number;
  cols: number;
  rows: number;
  /** Solid margin in mm: left and right along X, front and back along Y. */
  padLeft: number;
  padRight: number;
  padFront: number;
  padBack: number;
}

/** Drops float noise such as 3.9999999 so equal lengths compare equal and print cleanly. */
const tidy = (mm: number): number => Math.round(mm * 1000) / 1000;

/** Outside size of a piece in mm. */
export function pieceSizeMm(p: BaseplatePiece): { width: number; depth: number } {
  return { width: tidy(p.cols * GRID_PITCH + p.padLeft + p.padRight), depth: tidy(p.rows * GRID_PITCH + p.padFront + p.padBack) };
}

/** Whole cells that fit in a length; the epsilon keeps 252 / 42 from landing on 5.999. */
const cellsIn = (lengthMm: number): number => Math.max(0, Math.floor((lengthMm + 1e-9) / GRID_PITCH));

/**
 * Cell counts of the pieces along one axis: as few pieces as the bed allows,
 * as even as possible. The first and last piece also carry the margin, so
 * they may hold fewer cells than a middle piece.
 */
export function splitAxis(cells: number, padStart: number, padEnd: number, bedMm: number): number[] {
  if (cells <= 0) return [];
  if (!(bedMm >= MIN_BED_MM)) throw new Error(`Print bed size must be at least ${MIN_BED_MM} mm, got ${bedMm}`);
  if (cells <= cellsIn(bedMm - padStart - padEnd)) return [cells];
  const capFirst = cellsIn(bedMm - padStart);
  const capLast = cellsIn(bedMm - padEnd);
  const capMid = cellsIn(bedMm);
  let k = 2;
  while (capFirst + capLast + (k - 2) * capMid < cells) k++;
  const caps = Array.from({ length: k }, (_, i) => (i === 0 ? capFirst : i === k - 1 ? capLast : capMid));
  const counts = Array.from({ length: k }, (_, i) => Math.floor(cells / k) + (i < cells % k ? 1 : 0));
  // An even share can be more than an edge piece holds; hand the excess to the piece with the most room.
  for (;;) {
    const over = counts.findIndex((c, i) => c > caps[i]!);
    if (over < 0) break;
    let roomiest = 0;
    for (let i = 1; i < k; i++) if (caps[i]! - counts[i]! > caps[roomiest]! - counts[roomiest]!) roomiest = i;
    counts[over]!--;
    counts[roomiest]!++;
  }
  return counts;
}

/**
 * The pieces that make up the baseplate for a space. The grid sits where the
 * space's alignment puts it; with fillLeftover the leftover width and depth
 * become solid margin on the outer pieces, so the plate fills the space and
 * cannot slide. Without it the plate covers the grid only.
 */
export function baseplatePieces(space: SpaceSpec, spec: BaseplateSpec): BaseplatePiece[] {
  const g = spaceGrid(space);
  if (g.cols === 0 || g.rows === 0) return [];
  const fill = spec.fillLeftover;
  const padLeft = fill ? tidy(g.offsetX) : 0;
  const padRight = fill ? tidy(g.slackX - g.offsetX) : 0;
  const padFront = fill ? tidy(g.offsetY) : 0;
  const padBack = fill ? tidy(g.slackY - g.offsetY) : 0;
  const xs = splitAxis(g.cols, padLeft, padRight, spec.bedMm);
  const ys = splitAxis(g.rows, padFront, padBack, spec.bedMm);
  const pieces: BaseplatePiece[] = [];
  let row = 0;
  ys.forEach((rows, yi) => {
    let col = 0;
    xs.forEach((cols, xi) => {
      pieces.push({
        col,
        row,
        cols,
        rows,
        padLeft: xi === 0 ? padLeft : 0,
        padRight: xi === xs.length - 1 ? padRight : 0,
        padFront: yi === 0 ? padFront : 0,
        padBack: yi === ys.length - 1 ? padBack : 0,
      });
      col += cols;
    });
    row += rows;
  });
  return pieces;
}

export interface BaseplatePrintEntry {
  /** The first piece of this shape in the layout, front left first. */
  piece: BaseplatePiece;
  count: number;
}

/** Shape of a piece regardless of where it sits; a piece turned half a turn is the same print. */
function shapeKey(p: BaseplatePiece): string {
  const asIs = [p.padLeft, p.padRight, p.padFront, p.padBack].join(',');
  const halfTurn = [p.padRight, p.padLeft, p.padBack, p.padFront].join(',');
  return `${p.cols}x${p.rows}:${halfTurn < asIs ? halfTurn : asIs}`;
}

/** How many of each distinct piece to print, largest first. */
export function baseplatePrintList(pieces: BaseplatePiece[]): BaseplatePrintEntry[] {
  const byKey = new Map<string, BaseplatePrintEntry>();
  for (const p of pieces) {
    const key = shapeKey(p);
    const entry = byKey.get(key);
    if (entry) entry.count++;
    else byKey.set(key, { piece: p, count: 1 });
  }
  return [...byKey.values()].sort((a, b) => b.piece.cols * b.piece.rows - a.piece.cols * a.piece.rows);
}

/** Short name of a piece: its cells, then each margin, such as "6x3 cells, 2 mm left, 18 mm back". */
export function pieceLabel(p: BaseplatePiece): string {
  const parts = [`${p.cols}x${p.rows} cells`];
  if (p.padLeft > 0) parts.push(`${p.padLeft} mm left`);
  if (p.padRight > 0) parts.push(`${p.padRight} mm right`);
  if (p.padFront > 0) parts.push(`${p.padFront} mm front`);
  if (p.padBack > 0) parts.push(`${p.padBack} mm back`);
  return parts.join(', ');
}
