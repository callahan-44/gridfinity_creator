import { BIN_CLEARANCE, GRID_PITCH } from './constants';
import type { BinSpec } from './types';

/** Thickness of the dividers: their own setting, or the wall thickness when none was set. */
export function dividerThicknessOf(bin: Pick<BinSpec, 'dividerThickness' | 'wallThickness'>): number {
  return bin.dividerThickness ?? bin.wallThickness;
}

/** One compartment seen from above, in millimetres from the middle of the bin (x to the right, y to the back). */
export interface CompartmentRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Which sides are the bin's own walls rather than dividers. Taken from the position, never by comparing lengths. */
  wallLeft: boolean;
  wallRight: boolean;
  wallFront: boolean;
  wallBack: boolean;
}

/** The clear room between the walls, along the bin's width and depth. */
export function insideSize(bin: Pick<BinSpec, 'widthUnits' | 'depthUnits' | 'wallThickness'>): { width: number; depth: number } {
  return {
    width: bin.widthUnits * GRID_PITCH - BIN_CLEARANCE - 2 * bin.wallThickness,
    depth: bin.depthUnits * GRID_PITCH - BIN_CLEARANCE - 2 * bin.wallThickness,
  };
}

/** Clear spans along one axis between walls and dividers; [lo, hi, touchesWallAtLo, touchesWallAtHi]. */
function axisSpans(length: number, fractions: readonly number[], thickness: number): Array<[number, number, boolean, boolean]> {
  const centres = [...fractions].sort((a, b) => a - b).map((f) => -length / 2 + f * length);
  const spans: Array<[number, number, boolean, boolean]> = [];
  for (let k = 0; k <= centres.length; k++) {
    const lo = k === 0 ? -length / 2 : centres[k - 1]! + thickness / 2;
    const hi = k === centres.length ? length / 2 : centres[k]! - thickness / 2;
    spans.push([lo, hi, k === 0, k === centres.length]);
  }
  return spans;
}

/** Every compartment of a bin, from the front left. Dividers closer together than their thickness leave a span of zero or less. */
export function compartmentRects(
  bin: Pick<BinSpec, 'widthUnits' | 'depthUnits' | 'wallThickness' | 'dividerThickness' | 'dividersX' | 'dividersY'>,
): CompartmentRect[] {
  const { width, depth } = insideSize(bin);
  const t = dividerThicknessOf(bin);
  const rects: CompartmentRect[] = [];
  for (const [y0, y1, wallFront, wallBack] of axisSpans(depth, bin.dividersY, t)) {
    for (const [x0, x1, wallLeft, wallRight] of axisSpans(width, bin.dividersX, t)) {
      rects.push({ x0, x1, y0, y1, wallLeft, wallRight, wallFront, wallBack });
    }
  }
  return rects;
}
