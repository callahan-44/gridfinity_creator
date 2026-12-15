// Gridfinity baseplate piece, built with manifold-3d: a rectangular block
// with one receiving socket cut per cell.
import type { BaseplatePiece } from '../baseplate';
import { pieceSizeMm } from '../baseplate';
import { GRID_PITCH, SOCKET_CHAMFER_BOTTOM, SOCKET_CHAMFER_TOP, SOCKET_VERTICAL } from '../constants';
import { loft } from './bin';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';

/** Height of the receiving profile, which is the height of an open-frame baseplate. */
export const SOCKET_HEIGHT = SOCKET_CHAMFER_BOTTOM + SOCKET_VERTICAL + SOCKET_CHAMFER_TOP; // 4.65

const SOCKET_INSET_MID = SOCKET_CHAMFER_TOP;
const SOCKET_INSET_BOTTOM = SOCKET_INSET_MID + SOCKET_CHAMFER_BOTTOM;

/** How far cutters run past the faces they cut through, to avoid coincident faces. */
const OVERLAP = 0.01;

/**
 * Builds one baseplate piece. Origin: centre of the piece in XY, underside at
 * z = 0. `floorMm` is solid material under the sockets; 0 gives the standard
 * open frame, where a bin's feet reach the surface the plate lies on. The
 * caller owns the returned Manifold and must delete() it.
 */
export function buildBaseplateManifold(wasm: ManifoldToplevel, piece: BaseplatePiece, floorMm: number): Manifold {
  const { Manifold } = wasm;
  if (!Number.isInteger(piece.cols) || !Number.isInteger(piece.rows) || piece.cols < 1 || piece.rows < 1) {
    throw new Error(`Baseplate piece must be at least 1x1 whole cells, got ${piece.cols}x${piece.rows}`);
  }
  if (!(floorMm >= 0) || !Number.isFinite(floorMm)) throw new Error(`Baseplate floor thickness must be 0 or more, got ${floorMm}`);
  const temps: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(m: T): T => {
    temps.push(m);
    return m;
  };
  try {
    const { width, depth } = pieceSizeMm(piece);
    const top = floorMm + SOCKET_HEIGHT;
    const block = keep(keep(Manifold.cube([width, depth, top], true)).translate(0, 0, top / 2));

    // Min corner of the cell block, with the block's margins around it.
    const x0 = -width / 2 + piece.padLeft;
    const y0 = -depth / 2 + piece.padFront;
    // An open frame is cut right through; with a floor the socket stops on it.
    const bottom = floorMm > 0 ? [{ z: floorMm, inset: SOCKET_INSET_BOTTOM }] : [{ z: -1, inset: SOCKET_INSET_BOTTOM }, { z: 0, inset: SOCKET_INSET_BOTTOM }];
    const sockets: Manifold[] = [];
    for (let ix = 0; ix < piece.cols; ix++) {
      for (let iy = 0; iy < piece.rows; iy++) {
        const cell = { cx: x0 + (ix + 0.5) * GRID_PITCH, cy: y0 + (iy + 0.5) * GRID_PITCH, hx: GRID_PITCH / 2, hy: GRID_PITCH / 2 };
        sockets.push(
          keep(
            loft(wasm, cell, [
              ...bottom,
              { z: floorMm + SOCKET_CHAMFER_BOTTOM, inset: SOCKET_INSET_MID },
              { z: floorMm + SOCKET_CHAMFER_BOTTOM + SOCKET_VERTICAL, inset: SOCKET_INSET_MID },
              { z: top, inset: 0 },
              // The top chamfer carries on past the plate top, so neighbouring
              // cutters overlap there instead of meeting in a shared face.
              { z: top + OVERLAP, inset: -OVERLAP },
            ]),
          ),
        );
      }
    }
    return block.subtract(keep(Manifold.union(sockets)));
  } finally {
    for (const m of temps) m.delete();
  }
}
