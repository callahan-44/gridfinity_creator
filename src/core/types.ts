/** A bin design. All lengths are millimetres unless the name says units. */
export interface BinSpec {
  id: string;
  name: string;
  /** Footprint in grid cells along X and Y before rotation. Integers, 1 or more. */
  widthUnits: number;
  depthUnits: number;
  /** Height in 7 mm U, foot bottom to body top, lip excluded. Integer, 2 or more (1 or more for an imported model). */
  heightUnits: number;
  /** Adds the 4.4 mm stacking lip so another bin can sit on top. */
  stackingLip: boolean;
  wallThickness: number;
  /**
   * Divider centre lines as fractions (0..1, exclusive) of the interior width
   * (dividersX, walls running along Y) and interior depth (dividersY, walls
   * running along X). Empty arrays mean one open compartment.
   */
  dividersX: number[];
  dividersY: number[];
  /** Divider height as a fraction (0..1] of the interior height from floor to body top. */
  dividerHeightRatio: number;
  /**
   * Thickness of every divider in mm. Absent means the wall thickness, so a
   * design that never set it keeps following its walls. A thick divider with
   * curved corners turns the compartments into round or oval holes.
   */
  dividerThickness?: number;
  /** Rounds the corners of every compartment as seen from above. Absent means sharp corners. */
  compartmentCorners?: CornerSpec;
  /** When present, each divider's top dips along a parabola, deepest in the middle. Absent means flat tops. */
  dividerScallop?: ScallopSpec;
  /** Display colour in the planner, CSS hex. */
  color: string;
  /**
   * Set when the design is a model read from an STL or 3MF instead of one
   * this app generates. The units, height and lip above then describe how the
   * planner should treat it; wall and divider fields are unused.
   */
  imported?: ImportedSource;
}

/**
 * How far a divider's top is scooped down, as fractions of the divider's
 * height above the floor (0 = no dip, 0.5 = half the divider cut away).
 * The dip is a parabola: startDepthRatio where the divider meets a wall,
 * middleDepthRatio halfway along. The middle is never shallower than the
 * ends, so the deepest part is where a hand reaches in.
 */
export interface ScallopSpec {
  startDepthRatio: number;
  middleDepthRatio: number;
}

/**
 * How round the corners of each compartment are, as seen from above. A
 * ratio is a share of half the compartment's shorter side: 0 is a sharp
 * corner, 1 a half-circle end. On a square compartment 1 at every corner
 * makes a round hole; on a long one it makes a stadium. Two kinds of
 * corner can differ, so a hole can be made oval or egg-shaped.
 */
export interface CornerSpec {
  /** Corners that touch an outer wall of the bin, including where a divider meets the wall. */
  wallRadiusRatio: number;
  /** Corners where two dividers cross. */
  centreRadiusRatio: number;
}

export interface ImportedSource {
  /** Key of the triangles, which are stored apart from the project. */
  meshId: string;
  fileName: string;
  /** Bounding box of the model in mm: X, Y, Z. */
  sizeMm: [number, number, number];
}

export type Align = 'start' | 'center' | 'end';

/** A physical space bins are laid out in, such as a drawer. */
export interface SpaceSpec {
  name: string;
  /** Inside dimensions: X (left to right), Y (front to back), Z (floor to lowest obstruction). */
  widthMm: number;
  depthMm: number;
  heightMm: number;
  /** How far above the floor the bottom of a bin's feet sits once seated in the baseplate. */
  seatHeightMm: number;
  /** Where the whole-cell grid sits when the space is not a multiple of 42 mm. */
  alignX: Align;
  alignY: Align;
}

/** One bin placed in the space. */
export interface Placement {
  id: string;
  binId: string;
  /** Grid cell of the footprint's min corner. */
  col: number;
  row: number;
  /** Swaps width and depth. */
  rotated: boolean;
  /** Height of the foot bottom above the seat, in U. 0 means it sits in the baseplate. */
  zUnits: number;
}

/** How the baseplate for the space is made. */
export interface BaseplateSpec {
  /** Side of the (square) print bed; the plate is split into pieces that fit it. */
  bedMm: number;
  /** Fill the leftover width and depth with solid margin, so the plate spans the whole space. */
  fillLeftover: boolean;
}

export interface Project {
  version: 1;
  space: SpaceSpec;
  baseplate: BaseplateSpec;
  bins: BinSpec[];
  placements: Placement[];
}

/** Triangle mesh in millimetres, Z up. Origin: footprint centre in XY, foot bottom at z = 0. */
export interface MeshData {
  /** xyz triples. */
  positions: Float32Array;
  /** Vertex index triples, counter-clockwise seen from outside. */
  indices: Uint32Array;
}
