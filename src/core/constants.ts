// Gridfinity dimensions in millimetres. These follow the published Gridfinity
// specification; every other module derives its numbers from here.

/** Centre-to-centre distance of grid cells. */
export const GRID_PITCH = 42;

/** Height of one U. A bin of height N is N * 7 mm from foot bottom to body top, lip excluded. */
export const UNIT_HEIGHT = 7;

/** A bin is this much smaller than its grid footprint in total (0.25 mm per side). */
export const BIN_CLEARANCE = 0.5;

/** Outer corner radius of a bin body and of the top of each foot. */
export const BIN_CORNER_RADIUS = 3.75;

/** Corner radius of a baseplate cell, and of the stacking-lip recess before it is clipped to the bin outline. */
export const CELL_CORNER_RADIUS = 4;

/**
 * Foot profile, bottom to top: a 45 degree chamfer, a vertical run, a second
 * 45 degree chamfer. Each foot is 41.5 mm wide at its top and 35.6 mm at its bottom.
 */
export const FOOT_CHAMFER_BOTTOM = 0.8;
export const FOOT_VERTICAL = 1.8;
export const FOOT_CHAMFER_TOP = 2.15;
export const FOOT_HEIGHT = FOOT_CHAMFER_BOTTOM + FOOT_VERTICAL + FOOT_CHAMFER_TOP; // 4.75

/**
 * Receiving profile (baseplate cell, and the recess inside a stacking lip),
 * bottom to top, measured as an inset from the 42 mm cell outline:
 * inset 2.85 at the bottom, a 0.7 chamfer out to 2.15, a 1.8 vertical run,
 * then a 2.15 chamfer out to 0. The stacking lip is this profile cut off at
 * 4.4 mm, where the inset equals the 0.25 mm bin clearance.
 */
export const SOCKET_CHAMFER_BOTTOM = 0.7;
export const SOCKET_VERTICAL = 1.8;
export const SOCKET_CHAMFER_TOP = 2.15;

/** Height the stacking lip adds above the body top. */
export const LIP_HEIGHT = 4.4;

/** Top of the solid floor, measured from the foot bottom. Bins shorter than 2U have no usable interior. */
export const FLOOR_TOP = 7;

/** A scallop never cuts away more than this share of a divider, so something is left to divide with. */
export const MAX_SCALLOP_DEPTH_RATIO = 0.9;

/** Dividers are at least two printed lines thick, and at most this thick (solid plastic between round holes). */
export const MIN_DIVIDER_THICKNESS = 0.8;
export const MAX_DIVIDER_THICKNESS = 20;

export const MIN_HEIGHT_UNITS = 2;
export const DEFAULT_WALL_THICKNESS = 1.2;
export const MIN_WALL_THICKNESS = 0.8;
export const MAX_WALL_THICKNESS = 2.6;
