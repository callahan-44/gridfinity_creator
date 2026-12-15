import { compartmentRects, dividerThicknessOf } from './compartments';
import { BIN_CLEARANCE, FLOOR_TOP, GRID_PITCH, LIP_HEIGHT, SOCKET_CHAMFER_BOTTOM, SOCKET_CHAMFER_TOP, UNIT_HEIGHT } from './constants';
import type { Align, BinSpec, Placement, Project, SpaceSpec } from './types';

/** The whole-cell grid that fits in a space, and where it sits. */
export interface SpaceGrid {
  cols: number;
  rows: number;
  /** Distance from the space's min corner to the grid's min corner. */
  offsetX: number;
  offsetY: number;
  /** Unused width and depth in total (the filler strips). */
  slackX: number;
  slackY: number;
}

function alignOffset(slack: number, align: Align): number {
  if (align === 'start') return 0;
  if (align === 'end') return slack;
  return slack / 2;
}

export function spaceGrid(space: SpaceSpec): SpaceGrid {
  const cols = Math.max(0, Math.floor(space.widthMm / GRID_PITCH));
  const rows = Math.max(0, Math.floor(space.depthMm / GRID_PITCH));
  const slackX = space.widthMm - cols * GRID_PITCH;
  const slackY = space.depthMm - rows * GRID_PITCH;
  return {
    cols,
    rows,
    slackX,
    slackY,
    offsetX: alignOffset(slackX, space.alignX),
    offsetY: alignOffset(slackY, space.alignY),
  };
}

/**
 * The grid cell containing a point given in the space's own millimetres
 * (origin at the left front corner). The cell may lie outside the grid; the
 * placement rules decide whether that is allowed.
 */
export function cellAtPoint(grid: SpaceGrid, xMm: number, yMm: number): { col: number; row: number } {
  return { col: Math.floor((xMm - grid.offsetX) / GRID_PITCH), row: Math.floor((yMm - grid.offsetY) / GRID_PITCH) };
}

export interface Footprint {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

export function footprint(bin: BinSpec, p: Pick<Placement, 'col' | 'row' | 'rotated'>): Footprint {
  return {
    col: p.col,
    row: p.row,
    cols: p.rotated ? bin.depthUnits : bin.widthUnits,
    rows: p.rotated ? bin.widthUnits : bin.depthUnits,
  };
}

function overlaps(a: Footprint, b: Footprint): boolean {
  return a.col < b.col + b.cols && b.col < a.col + a.cols && a.row < b.row + b.rows && b.row < a.row + a.rows;
}

function contains(outer: Footprint, inner: Footprint): boolean {
  return (
    inner.col >= outer.col &&
    inner.row >= outer.row &&
    inner.col + inner.cols <= outer.col + outer.cols &&
    inner.row + inner.rows <= outer.row + outer.rows
  );
}

/** Height of the top of a placed bin above the space floor, lip included. */
/** The usable room inside a generated bin, in millimetres. */
export interface InteriorSize {
  /** Wall to wall, along the bin's width and depth. */
  width: number;
  depth: number;
  /**
   * The clear opening at the top. A stacking lip is thicker than a thin wall,
   * so it overhangs the inside and things must pass through this smaller gap.
   */
  openingWidth: number;
  openingDepth: number;
  /** Floor to the very top of the bin, lip included. */
  heightToTop: number;
  /**
   * Floor to the underside of a bin stacked on top. That bin's feet sit down
   * inside the lip and rest on the body top, so the lip's height is not
   * usable. Undefined without a lip, since nothing can stack on such a bin.
   */
  heightIfStacked: number | undefined;
  /**
   * The clear span of each compartment between dividers, as [start, end]
   * measured from the inside of the left wall (columns) or front wall (rows).
   * A bin without dividers has one span covering the whole inside.
   */
  columns: [number, number][];
  rows: [number, number][];
  /**
   * Each compartment seen from above, front left first: its clear width and
   * depth, and the widest round object (a tube) that can be lowered in and
   * stands in it. Rounding the corners never shrinks that: the largest
   * circle in a rounded rectangle is as wide as its shorter side. Under a
   * lip the rim overhangs the wall, so a side that touches a wall loses that.
   */
  holes: { width: number; depth: number; fitsTube: number }[];
}

/** Splits an inside length at its dividers, which are centred on their fraction and have the given thickness. */
function compartmentSpans(length: number, fractions: readonly number[], thickness: number): [number, number][] {
  const spans: [number, number][] = [];
  let start = 0;
  for (const f of [...fractions].sort((a, b) => a - b)) {
    // Two dividers set closer together than their own thickness leave no gap between them.
    spans.push([start, Math.max(start, f * length - thickness / 2)]);
    start = Math.min(length, f * length + thickness / 2);
  }
  spans.push([start, length]);
  return spans;
}

export function interiorSize(bin: BinSpec): InteriorSize {
  const outerW = bin.widthUnits * GRID_PITCH - BIN_CLEARANCE;
  const outerD = bin.depthUnits * GRID_PITCH - BIN_CLEARANCE;
  // Thickness of the lip at its base, measured from the bin's outer face.
  const lipBase = SOCKET_CHAMFER_BOTTOM + SOCKET_CHAMFER_TOP - BIN_CLEARANCE / 2;
  const rim = bin.stackingLip ? Math.max(bin.wallThickness, lipBase) : bin.wallThickness;
  const body = bin.heightUnits * UNIT_HEIGHT - FLOOR_TOP;
  const width = outerW - 2 * bin.wallThickness;
  const depth = outerD - 2 * bin.wallThickness;
  const divider = dividerThicknessOf(bin);
  // How far the lip reaches in past the wall.
  const overhang = rim - bin.wallThickness;
  return {
    width,
    depth,
    columns: compartmentSpans(width, bin.dividersX, divider),
    rows: compartmentSpans(depth, bin.dividersY, divider),
    holes: compartmentRects(bin).map((r) => {
      const w = r.x1 - r.x0;
      const d = r.y1 - r.y0;
      const across = w - overhang * (Number(r.wallLeft) + Number(r.wallRight));
      const along = d - overhang * (Number(r.wallFront) + Number(r.wallBack));
      return { width: w, depth: d, fitsTube: Math.max(0, Math.min(across, along)) };
    }),
    openingWidth: outerW - 2 * rim,
    openingDepth: outerD - 2 * rim,
    heightToTop: body + (bin.stackingLip ? LIP_HEIGHT : 0),
    heightIfStacked: bin.stackingLip ? body : undefined,
  };
}

export function topHeightMm(space: SpaceSpec, bin: BinSpec, zUnits: number): number {
  return space.seatHeightMm + (zUnits + bin.heightUnits) * UNIT_HEIGHT + (bin.stackingLip ? LIP_HEIGHT : 0);
}

/**
 * Largest total U a single stack can reach in this space. A stack whose top
 * bin has a lip needs 4.4 mm more than one whose top bin does not.
 */
export function maxStackUnits(space: SpaceSpec, topHasLip: boolean): number {
  const usable = space.heightMm - space.seatHeightMm - (topHasLip ? LIP_HEIGHT : 0);
  return Math.max(0, Math.floor((usable + 1e-9) / UNIT_HEIGHT));
}

export type IssueKind = 'missing-bin' | 'out-of-bounds' | 'overlap' | 'unsupported' | 'too-tall';

export interface Issue {
  kind: IssueKind;
  placementId: string;
  message: string;
}

interface Resolved {
  p: Placement;
  bin: BinSpec;
  fp: Footprint;
}

function resolve(project: Pick<Project, 'bins' | 'placements'>): { resolved: Resolved[]; issues: Issue[] } {
  const byId = new Map(project.bins.map((b) => [b.id, b]));
  const resolved: Resolved[] = [];
  const issues: Issue[] = [];
  for (const p of project.placements) {
    const bin = byId.get(p.binId);
    if (!bin) {
      issues.push({ kind: 'missing-bin', placementId: p.id, message: 'This placement refers to a bin design that no longer exists.' });
      continue;
    }
    resolved.push({ p, bin, fp: footprint(bin, p) });
  }
  return { resolved, issues };
}

/**
 * Why a bin at height z is or is not supported.
 *
 * A bin above the baseplate is supported only when its footprint is exactly
 * tiled by lipped bins whose body tops are at z. A foot needs the lip wall of
 * the bin below on its outer sides; a small bin on part of a larger bin's
 * opening has nothing holding it and slides, and a bin overhanging the bins
 * below has feet hanging in the air. Requiring whole lower bins under the
 * footprint rules out both.
 */
function supportProblem(target: Resolved, others: Resolved[]): string | null {
  if (target.p.zUnits === 0) return null;
  const below = others.filter((o) => o.p.zUnits + o.bin.heightUnits === target.p.zUnits && overlaps(o.fp, target.fp));
  let coveredCells = 0;
  for (const o of below) {
    if (!o.bin.stackingLip) return `"${o.bin.name}" below has no stacking lip.`;
    if (!contains(target.fp, o.fp)) return `It only partly covers "${o.bin.name}" below; it must sit on whole bins.`;
    coveredCells += o.fp.cols * o.fp.rows;
  }
  if (coveredCells < target.fp.cols * target.fp.rows) return 'Part of it has no bin directly underneath at the right height.';
  return null;
}

/** Every rule violation in a project. An empty array means the layout is buildable. */
export function validate(project: Project): Issue[] {
  const { resolved, issues } = resolve(project);
  const grid = spaceGrid(project.space);

  for (const r of resolved) {
    const { fp, p, bin } = r;
    if (fp.col < 0 || fp.row < 0 || fp.col + fp.cols > grid.cols || fp.row + fp.rows > grid.rows || p.zUnits < 0) {
      issues.push({ kind: 'out-of-bounds', placementId: p.id, message: `"${bin.name}" is outside the ${grid.cols} x ${grid.rows} grid.` });
    }
    const top = topHeightMm(project.space, bin, p.zUnits);
    if (top > project.space.heightMm + 1e-9) {
      issues.push({
        kind: 'too-tall',
        placementId: p.id,
        message: `"${bin.name}" tops out at ${top.toFixed(1)} mm; the space is ${project.space.heightMm} mm high.`,
      });
    }
    const others = resolved.filter((o) => o !== r);
    const problem = supportProblem(r, others);
    if (problem) issues.push({ kind: 'unsupported', placementId: p.id, message: `"${bin.name}" is not supported. ${problem}` });
  }

  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i]!;
      const b = resolved[j]!;
      const zOverlap = a.p.zUnits < b.p.zUnits + b.bin.heightUnits && b.p.zUnits < a.p.zUnits + a.bin.heightUnits;
      if (zOverlap && overlaps(a.fp, b.fp)) {
        issues.push({ kind: 'overlap', placementId: b.p.id, message: `"${b.bin.name}" overlaps "${a.bin.name}".` });
      }
    }
  }
  return issues;
}

export interface DropResult {
  /** Height in U the bin would rest at: on the baseplate, or on top of the stack under it. */
  zUnits: number;
  /** Null when the drop is allowed; otherwise why not. */
  problem: string | null;
}

/**
 * Where a bin lands if dropped onto a cell: it falls until it meets the
 * baseplate or the tallest bin under its footprint. `ignorePlacementId` lets
 * a bin being moved ignore its own old position.
 */
export function dropAt(
  project: Project,
  bin: BinSpec,
  at: Pick<Placement, 'col' | 'row' | 'rotated'>,
  ignorePlacementId?: string,
): DropResult {
  const grid = spaceGrid(project.space);
  const fp = footprint(bin, at);
  const { resolved } = resolve({
    bins: project.bins,
    placements: project.placements.filter((p) => p.id !== ignorePlacementId),
  });

  let zUnits = 0;
  for (const o of resolved) {
    if (overlaps(o.fp, fp)) zUnits = Math.max(zUnits, o.p.zUnits + o.bin.heightUnits);
  }

  if (fp.col < 0 || fp.row < 0 || fp.col + fp.cols > grid.cols || fp.row + fp.rows > grid.rows) {
    return { zUnits, problem: 'Outside the grid.' };
  }
  const target: Resolved = { p: { id: '', binId: bin.id, ...at, zUnits }, bin, fp };
  const support = supportProblem(target, resolved);
  if (support) return { zUnits, problem: support };
  const top = topHeightMm(project.space, bin, zUnits);
  if (top > project.space.heightMm + 1e-9) {
    return { zUnits, problem: `Too tall: ${top.toFixed(1)} mm in a ${project.space.heightMm} mm space.` };
  }
  return { zUnits, problem: null };
}

/** Placements that rest, directly or through other bins, on the given one. Removing or moving a bin takes these with it. */
export function placementsAbove(project: Project, placementId: string): Placement[] {
  const { resolved } = resolve(project);
  const start = resolved.find((r) => r.p.id === placementId);
  if (!start) return [];
  const found = new Set<Resolved>();
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    for (const o of resolved) {
      if (found.has(o) || o === start) continue;
      if (o.p.zUnits === cur.p.zUnits + cur.bin.heightUnits && overlaps(o.fp, cur.fp)) {
        found.add(o);
        queue.push(o);
      }
    }
  }
  return [...found].map((r) => r.p);
}

/**
 * Ids of the placements that go when a bin design is deleted: its own
 * placements and everything resting on them, which would otherwise be left
 * floating.
 */
export function placementsLostWithBin(project: Project, binId: string): Set<string> {
  const lost = new Set<string>();
  for (const p of project.placements) {
    if (p.binId !== binId) continue;
    lost.add(p.id);
    for (const above of placementsAbove(project, p.id)) lost.add(above.id);
  }
  return lost;
}

export interface PrintListEntry {
  bin: BinSpec;
  count: number;
}

/** How many of each bin design the layout uses, most used first. */
export function printList(project: Project): PrintListEntry[] {
  const counts = new Map<string, number>();
  for (const p of project.placements) counts.set(p.binId, (counts.get(p.binId) ?? 0) + 1);
  return project.bins
    .map((bin) => ({ bin, count: counts.get(bin.id) ?? 0 }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count);
}
