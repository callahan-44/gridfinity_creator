import { DEFAULT_BASEPLATE } from './baseplate';
import { DEFAULT_WALL_THICKNESS } from './constants';
import type { BinSpec, Project, SpaceSpec } from './types';

/**
 * The vanity drawer: 760 x 270 x 160 mm inside, with an 18 x 6 baseplate that
 * is 3.5 mm thick. Bins are assumed to seat on top of that thickness, which is
 * the cautious reading until the real seat height is measured.
 */
export const VANITY_SPACE: SpaceSpec = {
  name: 'Vanity',
  widthMm: 760,
  depthMm: 270,
  heightMm: 160,
  seatHeightMm: 3.5,
  alignX: 'center',
  alignY: 'start',
};

export function newBin(id: string, overrides: Partial<BinSpec> = {}): BinSpec {
  return {
    id,
    name: 'Bin',
    widthUnits: 2,
    depthUnits: 2,
    heightUnits: 5,
    stackingLip: true,
    wallThickness: DEFAULT_WALL_THICKNESS,
    dividersX: [],
    dividersY: [],
    dividerHeightRatio: 1,
    color: '#4f9d69',
    ...overrides,
  };
}

export function newProject(): Project {
  return { version: 1, space: { ...VANITY_SPACE }, baseplate: { ...DEFAULT_BASEPLATE }, bins: [], placements: [] };
}
