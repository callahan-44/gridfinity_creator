import { MAX_DIVIDER_THICKNESS, MAX_SCALLOP_DEPTH_RATIO, MAX_WALL_THICKNESS, MIN_DIVIDER_THICKNESS, MIN_HEIGHT_UNITS, MIN_WALL_THICKNESS } from '../constants';
import type { BinSpec } from '../types';

/** Throws an Error naming the bad field if the spec cannot be built. */
export function validateBinSpec(spec: BinSpec): void {
  const where = `Bin "${spec.name}" (${spec.id})`;
  for (const key of ['widthUnits', 'depthUnits'] as const) {
    const v = spec[key];
    if (!Number.isInteger(v) || v < 1) {
      throw new Error(`${where}: ${key} must be a whole number of 1 or more, got ${v}`);
    }
  }
  // An imported model is used as it is, so only the numbers the planner needs
  // are checked; it may be a 1U tray, which this app could not generate.
  const minHeight = spec.imported ? 1 : MIN_HEIGHT_UNITS;
  if (!Number.isInteger(spec.heightUnits) || spec.heightUnits < minHeight) {
    throw new Error(`${where}: heightUnits must be a whole number of ${minHeight} or more, got ${spec.heightUnits}`);
  }
  if (spec.imported) return;
  const t = spec.wallThickness;
  if (!Number.isFinite(t) || t < MIN_WALL_THICKNESS || t > MAX_WALL_THICKNESS) {
    throw new Error(
      `${where}: wallThickness must be between ${MIN_WALL_THICKNESS} and ${MAX_WALL_THICKNESS} mm, got ${t}`,
    );
  }
  for (const key of ['dividersX', 'dividersY'] as const) {
    // Specs can come from a loaded project file, so the shape is not guaranteed.
    if (!Array.isArray(spec[key])) {
      throw new Error(`${where}: ${key} must be a list of fractions, got ${typeof spec[key]}`);
    }
    for (const f of spec[key]) {
      if (!Number.isFinite(f) || f <= 0 || f >= 1) {
        throw new Error(`${where}: ${key} entries must be fractions strictly between 0 and 1, got ${f}`);
      }
    }
  }
  const r = spec.dividerHeightRatio;
  if (!Number.isFinite(r) || r <= 0 || r > 1) {
    throw new Error(`${where}: dividerHeightRatio must be greater than 0 and at most 1, got ${r}`);
  }
  const dt = spec.dividerThickness;
  if (dt !== undefined && (!Number.isFinite(dt) || dt < MIN_DIVIDER_THICKNESS || dt > MAX_DIVIDER_THICKNESS)) {
    throw new Error(`${where}: dividerThickness must be between ${MIN_DIVIDER_THICKNESS} and ${MAX_DIVIDER_THICKNESS} mm, got ${dt}`);
  }
  const corners = spec.compartmentCorners;
  if (corners !== undefined) {
    for (const key of ['wallRadiusRatio', 'centreRadiusRatio'] as const) {
      const v = corners[key];
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        throw new Error(`${where}: compartmentCorners.${key} must be between 0 and 1, got ${v}`);
      }
    }
  }
  const scallop = spec.dividerScallop;
  if (scallop !== undefined) {
    const { startDepthRatio: s, middleDepthRatio: m } = scallop;
    if (!Number.isFinite(s) || !Number.isFinite(m) || s < 0 || m > MAX_SCALLOP_DEPTH_RATIO) {
      throw new Error(`${where}: dividerScallop depths must be between 0 and ${MAX_SCALLOP_DEPTH_RATIO}, got ${s} and ${m}`);
    }
    if (m < s) {
      throw new Error(`${where}: dividerScallop middleDepthRatio (${m}) must not be less than startDepthRatio (${s}), or the dip would be deepest at the walls`);
    }
  }
}
