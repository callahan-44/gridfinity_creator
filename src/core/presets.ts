import { BIN_CLEARANCE, MAX_DIVIDER_THICKNESS, SOCKET_CHAMFER_BOTTOM, SOCKET_CHAMFER_TOP } from './constants';
import { insideSize } from './compartments';
import type { BinSpec, CornerSpec } from './types';

/** Least plastic left between two holes, or a hole and the outside: three printed lines. */
const MIN_GAP = 1.2;

export interface RoundHoles {
  dividerThickness: number;
  dividersX: number[];
  dividersY: number[];
  compartmentCorners: CornerSpec;
  /** Size of the holes in mm, along the width and depth. */
  holeWidth: number;
  holeDepth: number;
}

/** Hole count along one axis, and the divider thickness that makes the holes exactly holeSize. */
function layoutAxis(length: number, holeSize: number): { n: number; thickness: number } {
  const n = Math.floor((length + MIN_GAP) / (holeSize + MIN_GAP));
  return { n, thickness: n >= 2 ? (length - n * holeSize) / (n - 1) : Infinity };
}

/** Divider centre lines, as fractions of the inside length, for n equal holes with dividers of the given thickness between them. */
function fractions(length: number, n: number, thickness: number): number[] {
  const hole = (length - (n - 1) * thickness) / n;
  return Array.from({ length: n - 1 }, (_, i) => ((i + 1) * hole + (i + 0.5) * thickness) / length);
}

/**
 * Divider settings that make round holes for a tube: as many holes as fit,
 * with dividers thick enough that each hole is the tube's diameter plus the
 * clearance, and fully rounded corners. The axis that fits the holes most
 * tightly sets the thickness, so its holes come out exactly that size and
 * the other axis's are a little longer. Returns an error message when the
 * tube does not fit twice in either direction.
 */
export function roundHolePreset(bin: Pick<BinSpec, 'widthUnits' | 'depthUnits' | 'wallThickness' | 'stackingLip'>, tubeMm: number, clearanceMm: number): RoundHoles | { error: string } {
  // A stacking lip is thicker than a thin wall and overhangs the inside, so the holes against it must be that much bigger for the tube to pass.
  const lipBase = SOCKET_CHAMFER_BOTTOM + SOCKET_CHAMFER_TOP - BIN_CLEARANCE / 2;
  const overhang = bin.stackingLip ? Math.max(0, lipBase - bin.wallThickness) : 0;
  const hole = tubeMm + clearanceMm + overhang;
  if (!(tubeMm > 0) || !(clearanceMm >= 0) || !Number.isFinite(hole)) return { error: 'Enter the tube diameter in mm, and a clearance of 0 or more.' };
  const { width, depth } = insideSize(bin);
  const across = layoutAxis(width, hole);
  const along = layoutAxis(depth, hole);
  if (across.n < 1 || along.n < 1) return { error: 'The tube is too wide for this bin.' };
  if (across.n < 2 && along.n < 2) return { error: 'Only one tube fits across this bin each way; make the bin bigger to divide it.' };
  const thickness = Math.min(MAX_DIVIDER_THICKNESS, across.thickness, along.thickness);
  const used = (axis: { n: number }, length: number) => (axis.n >= 2 ? (length - (axis.n - 1) * thickness) / axis.n : length);
  return {
    dividerThickness: Math.round(thickness * 1000) / 1000,
    dividersX: across.n >= 2 ? fractions(width, across.n, thickness) : [],
    dividersY: along.n >= 2 ? fractions(depth, along.n, thickness) : [],
    compartmentCorners: { wallRadiusRatio: 1, centreRadiusRatio: 1 },
    holeWidth: used(across, width),
    holeDepth: used(along, depth),
  };
}
