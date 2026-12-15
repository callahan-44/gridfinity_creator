// Gridfinity bin solid, built with manifold-3d.
//
// Every horizontal outline in a bin is the same shape: a rounded rectangle
// inset from a grid outline (one 42 mm cell for a foot, the whole footprint
// otherwise) whose corner radius shrinks with the inset, so all outlines of
// one footprint share their corner centres. The foot, the stacking-lip recess
// and the inside of the walls are each described as a list of (z, inset)
// rings and lofted into a solid directly. That gives exact widths at the
// profile's break heights, which hull() cannot (the foot and recess profiles
// are not convex), and is far cheaper than unioning stacked frusta.
import {
  BIN_CLEARANCE,
  CELL_CORNER_RADIUS,
  FLOOR_TOP,
  FOOT_CHAMFER_BOTTOM,
  FOOT_CHAMFER_TOP,
  FOOT_HEIGHT,
  FOOT_VERTICAL,
  GRID_PITCH,
  LIP_HEIGHT,
  SOCKET_CHAMFER_BOTTOM,
  SOCKET_CHAMFER_TOP,
  SOCKET_VERTICAL,
  UNIT_HEIGHT,
} from '../constants';
import { compartmentRects, dividerThicknessOf } from '../compartments';
import type { BinSpec } from '../types';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';

/** Points per quarter-circle corner. 8 keeps a 1x1 bin to a few thousand triangles. */
const CORNER_SEGMENTS = 8;

/** Smallest corner radius any outline gets, so deep insets stay rounded. */
const MIN_CORNER_RADIUS = 0.5;

/** Inset of the bin's outer wall from its grid outline. */
const OUTER_INSET = BIN_CLEARANCE / 2; // 0.25

// Foot insets from its 42 mm cell outline: 0.25 at the top, 2.4 through the
// vertical run (37.2 wide), 3.2 at the bottom (35.6 wide).
const FOOT_INSET_TOP = OUTER_INSET;
const FOOT_INSET_MID = FOOT_INSET_TOP + FOOT_CHAMFER_TOP;
const FOOT_INSET_BOTTOM = FOOT_INSET_MID + FOOT_CHAMFER_BOTTOM;

// Receiving profile insets: 2.85 at the floor, 2.15 through the vertical run,
// and 0 where the top chamfer would end at 4.65 mm.
const SOCKET_INSET_MID = SOCKET_CHAMFER_TOP;
const SOCKET_INSET_BOTTOM = SOCKET_INSET_MID + SOCKET_CHAMFER_BOTTOM;
const SOCKET_VERTICAL_TOP = SOCKET_CHAMFER_BOTTOM + SOCKET_VERTICAL; // 2.5

/**
 * The receiving profile reaches the bin's outer wall (inset 0.25) exactly at
 * the lip top, which would leave a knife edge. The recess is instead capped at
 * this inset, a 0.3 mm flat on the lip top. 0.6 is the largest value that
 * cannot touch a stacked bin: that is the stacked foot's own inset 4.4 mm
 * above its bottom (the foot's top chamfer runs 0.35 mm inside the recess's).
 * 0.55 keeps 0.05 mm of clearance there.
 */
export const LIP_TOP_RECESS_INSET = 0.55;

/** Radius of the sweep where a divider lower than the body top rises into the wall. */
export const DIVIDER_SWEEP_RADIUS = 3;

/** Straight segments along the parabola of a scallop. Even for the tallest bin and deepest dip the facets stay within 0.2 mm of the curve. */
const SCALLOP_SEGMENTS = 24;

/** Below this radius the sweep is left out: it would be smaller than a printed line. */
const MIN_DIVIDER_SWEEP = 0.4;

/** Straight segments per sweep. 12 keeps the facets under 0.4 mm long. */
const DIVIDER_SWEEP_SEGMENTS = 12;

/** A corner rounder than this is left sharp: it would be smaller than a printed line. */
const MIN_FILLET_RADIUS = 0.4;

/** Furthest a corner arc may sit from the true circle, in mm, which sets how many segments it gets. */
const FILLET_SAG = 0.03;

/** Overlap used where two solids are unioned or subtracted, to avoid coincident faces. */
const OVERLAP = 0.01;

export interface Outline {
  /** Centre of the grid outline. */
  cx: number;
  cy: number;
  /** Half the grid outline's size (21 per cell). */
  hx: number;
  hy: number;
}

export interface Ring {
  z: number;
  inset: number;
}

/** CCW (seen from +Z) rounded rectangle, inset from the outline. */
function ringPoints(o: Outline, inset: number): Array<[number, number]> {
  const r = Math.max(CELL_CORNER_RADIUS - inset, MIN_CORNER_RADIUS);
  const ox = o.hx - inset - r;
  const oy = o.hy - inset - r;
  const corners: Array<[number, number]> = [
    [ox, oy],
    [-ox, oy],
    [-ox, -oy],
    [ox, -oy],
  ];
  const pts: Array<[number, number]> = [];
  corners.forEach(([sx, sy], q) => {
    for (let i = 0; i <= CORNER_SEGMENTS; i++) {
      const a = ((q + i / CORNER_SEGMENTS) * Math.PI) / 2;
      pts.push([o.cx + sx + r * Math.cos(a), o.cy + sy + r * Math.sin(a)]);
    }
  });
  return pts;
}

/** Solid swept through the rings (bottom to top), with flat caps. */
export function loft(wasm: ManifoldToplevel, o: Outline, rings: Ring[]): Manifold {
  for (let k = 1; k < rings.length; k++) {
    if (!(rings[k]!.z > rings[k - 1]!.z)) {
      throw new Error(`loft: ring heights must strictly increase, got ${rings[k - 1]!.z} then ${rings[k]!.z}`);
    }
  }
  const loops = rings.map((ring) => ringPoints(o, ring.inset));
  const n = loops[0]!.length;
  const k = rings.length;
  const verts = new Float32Array((n * k + 2) * 3);
  loops.forEach((loop, ri) => {
    loop.forEach(([x, y], i) => verts.set([x, y, rings[ri]!.z], (ri * n + i) * 3));
  });
  const bottomCentre = n * k;
  const topCentre = bottomCentre + 1;
  verts.set([o.cx, o.cy, rings[0]!.z], bottomCentre * 3);
  verts.set([o.cx, o.cy, rings[k - 1]!.z], topCentre * 3);

  const tris: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // Caps: rounded rectangles are convex, so a centre fan is valid.
    tris.push(bottomCentre, j, i);
    tris.push(topCentre, (k - 1) * n + i, (k - 1) * n + j);
    for (let ri = 0; ri + 1 < k; ri++) {
      const a0 = ri * n + i;
      const a1 = ri * n + j;
      const b0 = a0 + n;
      const b1 = a1 + n;
      tris.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: new Uint32Array(tris) });
  return new wasm.Manifold(mesh);
}

/** Height of the body top (foot bottom to body top, lip excluded). */
export function bodyTop(spec: BinSpec): number {
  return spec.heightUnits * UNIT_HEIGHT;
}

/** Overall height including the lip. */
export function overallHeight(spec: BinSpec): number {
  return bodyTop(spec) + (spec.stackingLip ? LIP_HEIGHT : 0);
}

/**
 * Builds the bin. The caller owns the returned Manifold and must delete() it.
 * Assumes the spec has been validated.
 */
export function buildBinManifold(wasm: ManifoldToplevel, spec: BinSpec): Manifold {
  const { Manifold } = wasm;
  const temps: Array<{ delete(): void }> = [];
  const keep = <T extends { delete(): void }>(m: T): T => {
    temps.push(m);
    return m;
  };

  try {
    const footprint: Outline = {
      cx: 0,
      cy: 0,
      hx: (spec.widthUnits * GRID_PITCH) / 2,
      hy: (spec.depthUnits * GRID_PITCH) / 2,
    };
    const top = bodyTop(spec);
    const overall = overallHeight(spec);
    const t = spec.wallThickness;
    const wallInset = OUTER_INSET + t;

    const outer = keep(
      loft(wasm, footprint, [
        { z: FOOT_HEIGHT, inset: OUTER_INSET },
        { z: overall, inset: OUTER_INSET },
      ]),
    );

    let cavityParts: Manifold[];
    if (!spec.stackingLip) {
      cavityParts = [
        keep(
          loft(wasm, footprint, [
            { z: FLOOR_TOP, inset: wallInset },
            { z: overall + 1, inset: wallInset },
          ]),
        ),
      ];
    } else {
      // The lip is 2.6 mm thick at its base, thicker than the wall. The wall's
      // inside slopes in at 45 degrees to meet the recess floor edge, so the
      // lip prints without supports. At the maximum wall thickness there is
      // no slope and the wall runs straight up.
      const slopeRun = SOCKET_INSET_BOTTOM - wallInset;
      const below: Ring[] = [{ z: FLOOR_TOP, inset: wallInset }];
      if (slopeRun > 1e-6) below.push({ z: top - slopeRun, inset: wallInset });
      below.push({ z: top, inset: SOCKET_INSET_BOTTOM });

      // Receiving profile above the body top, measured from it. Its bottom
      // chamfer is extended OVERLAP below the body top (narrowing as it goes
      // down), so it overlaps the cavity below instead of meeting it in a
      // coincident face, without widening the cavity there.
      const capHeight = SOCKET_VERTICAL_TOP + (SOCKET_INSET_MID - LIP_TOP_RECESS_INSET);
      const recess: Ring[] = [
        { z: top - OVERLAP, inset: SOCKET_INSET_BOTTOM + OVERLAP },
        { z: top, inset: SOCKET_INSET_BOTTOM },
        { z: top + SOCKET_CHAMFER_BOTTOM, inset: SOCKET_INSET_MID },
        { z: top + SOCKET_VERTICAL_TOP, inset: SOCKET_INSET_MID },
        { z: top + capHeight, inset: LIP_TOP_RECESS_INSET },
        { z: overall + 1, inset: LIP_TOP_RECESS_INSET },
      ];
      cavityParts = [keep(loft(wasm, footprint, below)), keep(loft(wasm, footprint, recess))];
    }
    const cavity = keep(Manifold.union(cavityParts));
    const shell = keep(outer.subtract(cavity));

    const parts: Manifold[] = [shell];

    // Feet, one per cell. Each runs OVERLAP into the body above 4.75 mm so the
    // union does not rely on exactly coincident faces.
    for (let ix = 0; ix < spec.widthUnits; ix++) {
      for (let iy = 0; iy < spec.depthUnits; iy++) {
        const cell: Outline = {
          cx: (ix - (spec.widthUnits - 1) / 2) * GRID_PITCH,
          cy: (iy - (spec.depthUnits - 1) / 2) * GRID_PITCH,
          hx: GRID_PITCH / 2,
          hy: GRID_PITCH / 2,
        };
        parts.push(
          keep(
            loft(wasm, cell, [
              { z: 0, inset: FOOT_INSET_BOTTOM },
              { z: FOOT_CHAMFER_BOTTOM, inset: FOOT_INSET_MID },
              { z: FOOT_CHAMFER_BOTTOM + FOOT_VERTICAL, inset: FOOT_INSET_MID },
              { z: FOOT_HEIGHT, inset: FOOT_INSET_TOP },
              { z: FOOT_HEIGHT + OVERLAP, inset: FOOT_INSET_TOP },
            ]),
          ),
        );
      }
    }

    const dividers = buildDividers(wasm, spec, footprint, keep);
    if (dividers) {
      // Clip to the outer wall so a divider near a rounded corner cannot poke
      // through it.
      parts.push(keep(dividers.intersect(outer)));
    }

    return Manifold.union(parts);
  } finally {
    for (const m of temps) m.delete();
  }
}

/**
 * Side view of a divider's top edge from the left wall to the right wall, as
 * (along, up) points. `half` is half the clear length between the walls,
 * `wallTop` the height of the edge where it meets a wall and `middleTop`
 * its height halfway along (not above wallTop). In between the edge is a
 * parabola. Where it meets each wall it is blended in with a circular arc of
 * radius DIVIDER_SWEEP_RADIUS that is tangent to both the wall and the
 * parabola, so there is no sharp inside corner. The arc makes the edge rise
 * above wallTop by at most its radius; it is made smaller, or left out, so
 * that the edge never rises above `ceiling`.
 */
export function dividerTopProfile(half: number, wallTop: number, middleTop: number, ceiling: number): Array<[number, number]> {
  const rise = wallTop - middleTop; // how far the edge climbs from the middle to the wall
  const k = rise / (half * half);
  const z = (s: number) => middleTop + k * s * s;
  const slope = (s: number) => 2 * k * s;
  // The radius is far smaller than half of even a 1x1 bin's inside, so the two ends never meet.
  const room = Math.min(DIVIDER_SWEEP_RADIUS, ceiling - wallTop);
  const r = room >= MIN_DIVIDER_SWEEP ? room : 0;

  // Where the arc leaves the parabola: the point whose normal, extended by r,
  // lands r short of the wall. The left side of the equation grows steadily
  // with s, so bisection finds it.
  let u = half;
  let arcStart = 0;
  let centre: [number, number] = [0, 0];
  if (r > 0) {
    const reach = (s: number) => s - (r * slope(s)) / Math.hypot(1, slope(s)) - (half - r);
    let lo = 0;
    let hi = half;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (reach(mid) < 0) lo = mid;
      else hi = mid;
    }
    u = (lo + hi) / 2;
    const len = Math.hypot(1, slope(u));
    centre = [u - (r * slope(u)) / len, z(u) + r / len];
    arcStart = Math.atan2(-1, slope(u)); // direction from the centre back to the parabola
  }

  // Centre line out to the wall: the parabola, then the arc up to the wall.
  const right: Array<[number, number]> = [];
  const steps = k > 0 ? SCALLOP_SEGMENTS : 1;
  for (let i = 0; i <= steps; i++) right.push([(u * i) / steps, z((u * i) / steps)]);
  if (r > 0) {
    const arcSteps = Math.max(2, Math.ceil((DIVIDER_SWEEP_SEGMENTS * -arcStart) / (Math.PI / 2)));
    for (let i = 1; i <= arcSteps; i++) {
      const a = arcStart * (1 - i / arcSteps);
      right.push([centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)]);
    }
  }
  const left = right.slice(1).reverse().map(([s, y]): [number, number] => [-s, y]);
  return [...left, ...right];
}

/** Counter-clockwise copy of a polygon; the 2D boolean treats clockwise loops as holes. */
function counterClockwise(points: Array<[number, number]>): Array<[number, number]> {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    area += x1 * y2 - x2 * y1;
  }
  return area < 0 ? [...points].reverse() : points;
}

/**
 * The material that rounds one compartment corner, as a polygon: the corner
 * square minus a quarter circle of radius r. (cx, cy) is the corner and
 * (ux, uy), each 1 or -1, point from it into the compartment. The polygon
 * reaches 0.05 mm past the two faces into the wall or divider, so it
 * fuses with them instead of touching along a shared edge.
 */
function cornerFillet(cx: number, cy: number, ux: number, uy: number, r: number): Array<[number, number]> {
  const e = 0.05;
  const segments = Math.min(24, Math.max(6, Math.ceil(Math.PI / 2 / (2 * Math.acos(1 - FILLET_SAG / r)))));
  const [ox, oy] = [cx + ux * r, cy + uy * r];
  const pts: Array<[number, number]> = [
    [cx - ux * e, cy - uy * e],
    [cx - ux * e, cy + uy * r],
  ];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * (Math.PI / 2);
    pts.push([ox - ux * r * Math.cos(a), oy - uy * r * Math.sin(a)]);
  }
  pts.push([cx + ux * r, cy - uy * e]);
  return counterClockwise(pts);
}

function buildDividers(
  wasm: ManifoldToplevel,
  spec: BinSpec,
  footprint: Outline,
  keep: <T extends { delete(): void }>(m: T) => T,
): Manifold | undefined {
  if (spec.dividersX.length === 0 && spec.dividersY.length === 0) return undefined;
  const { Manifold, CrossSection } = wasm;
  const t = dividerThicknessOf(spec);
  const wallInset = OUTER_INSET + spec.wallThickness;
  const innerW = 2 * (footprint.hx - wallInset);
  const innerD = 2 * (footprint.hy - wallInset);
  // Dividers start below the floor top so they fuse with the floor, and stop
  // at the body top at most, so they can never reach into the lip recess.
  const zBottom = FLOOR_TOP - 1;
  const zTop = FLOOR_TOP + spec.dividerHeightRatio * (bodyTop(spec) - FLOOR_TOP);
  // A divider lower than the body top would meet the wall in a sharp inside
  // corner. Its top instead sweeps up into the wall in a quarter circle, which
  // looks finished, is easier to wipe out, and braces the divider's ends. The
  // sweep stays below the body top so it never reaches into the lip recess.
  // With a scallop the top is first dipped along a parabola, and the sweep
  // then blends the parabola into the wall.
  const dividerHeight = zTop - FLOOR_TOP;
  const scallop = spec.dividerScallop;
  const wallTop = zTop - (scallop?.startDepthRatio ?? 0) * dividerHeight;
  const middleTop = zTop - (scallop?.middleDepthRatio ?? 0) * dividerHeight;

  /**
   * A divider running along X, centred on the origin: its side view (length
   * by height) extruded to the given thickness. It spans the full footprint
   * and is clipped to the outer wall by the caller, so it always meets the
   * walls whatever their shape.
   */
  const wall = (outerHalf: number, innerLength: number, thickness: number): Manifold => {
    const top = dividerTopProfile(innerLength / 2, wallTop, middleTop, bodyTop(spec));
    const end = top[top.length - 1]![1];
    // Counter-clockwise outline in (along, up): the bottom, up the right
    // side, back along the top from right to left, and down the left side.
    const outline: Array<[number, number]> = [[-outerHalf, zBottom], [outerHalf, zBottom], [outerHalf, end], ...[...top].reverse(), [-outerHalf, top[0]![1]]];
    // Extruded along Z about the origin, then stood up: the outline's "up" becomes Z.
    const flat = keep(Manifold.extrude([outline], thickness, 0, 0, 1, true));
    return keep(flat.rotate([90, 0, 0]));
  };

  const corners = spec.compartmentCorners;
  const rounded = corners !== undefined && (corners.wallRadiusRatio > 0 || corners.centreRadiusRatio > 0);

  if (!rounded) {
    const walls: Manifold[] = [];
    for (const f of spec.dividersX) {
      const x = -innerW / 2 + f * innerW;
      walls.push(keep(keep(wall(footprint.hy, innerD, t).rotate([0, 0, 90])).translate(x, 0, 0)));
    }
    for (const f of spec.dividersY) {
      const y = -innerD / 2 + f * innerD;
      walls.push(keep(wall(footprint.hx, innerW, t).translate(0, y, 0)));
    }
    return keep(Manifold.union(walls));
  }

  // Rounded compartments. The dividers and the corner fillets are drawn as
  // flat shapes seen from above, one set for the dividers running along Y
  // (at fixed x) and one for those along X, and stood up to full height.
  // Each set is then cut down to its own top edge, which is the side-view
  // profile every divider of that direction shares (lowered, scalloped, and
  // swept into the walls). A fillet beside a wall is cut by the divider it
  // belongs to; one where two dividers cross, or in a bin corner, takes the
  // higher of the two, as the crossing of two dividers already did.
  const { hx, hy } = footprint;
  const alongY: Array<Array<[number, number]>> = [];
  const alongX: Array<Array<[number, number]>> = [];
  for (const f of spec.dividersX) {
    const x = -innerW / 2 + f * innerW;
    alongY.push([[x - t / 2, -hy], [x + t / 2, -hy], [x + t / 2, hy], [x - t / 2, hy]]);
  }
  for (const f of spec.dividersY) {
    const y = -innerD / 2 + f * innerD;
    alongX.push([[-hx, y - t / 2], [hx, y - t / 2], [hx, y + t / 2], [-hx, y + t / 2]]);
  }
  for (const r of compartmentRects(spec)) {
    const w = r.x1 - r.x0;
    const d = r.y1 - r.y0;
    // Dividers set closer than their thickness leave nothing to round.
    if (w <= 0.01 || d <= 0.01) continue;
    const half = Math.min(w, d) / 2;
    const at: Array<[number, number, number, number, boolean, boolean]> = [
      [r.x0, r.y0, 1, 1, r.wallLeft, r.wallFront],
      [r.x1, r.y0, -1, 1, r.wallRight, r.wallFront],
      [r.x0, r.y1, 1, -1, r.wallLeft, r.wallBack],
      [r.x1, r.y1, -1, -1, r.wallRight, r.wallBack],
    ];
    for (const [cx, cy, ux, uy, wallX, wallY] of at) {
      const ratio = !wallX && !wallY ? corners!.centreRadiusRatio : corners!.wallRadiusRatio;
      const radius = ratio * half;
      if (radius < MIN_FILLET_RADIUS) continue;
      const fillet = cornerFillet(cx, cy, ux, uy, radius);
      // wallX: the side facing along x is a wall, so a divider meeting it runs along X.
      if (!wallX && wallY) alongY.push(fillet);
      else if (wallX && !wallY) alongX.push(fillet);
      else {
        alongY.push(fillet);
        alongX.push(fillet);
      }
    }
  }

  const height = bodyTop(spec) + 1 - zBottom;
  const solid = (shapes: Array<Array<[number, number]>>, envelope: () => Manifold): Manifold | undefined => {
    if (shapes.length === 0) return undefined;
    const flat = keep(new CrossSection(shapes));
    const column = keep(keep(Manifold.extrude(flat, height)).translate(0, 0, zBottom));
    return keep(column.intersect(envelope()));
  };
  // Envelopes: the side-view profile extended across the whole bin.
  const parts = [
    solid(alongY, () => keep(wall(hy, innerD, 2 * hx + 2).rotate([0, 0, 90]))),
    solid(alongX, () => wall(hx, innerW, 2 * hy + 2)),
  ].filter((m): m is Manifold => m !== undefined);
  return keep(Manifold.union(parts));
}
