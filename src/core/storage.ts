import { DEFAULT_BASEPLATE, MIN_BED_MM } from './baseplate';
import { MAX_DIVIDER_THICKNESS, MAX_SCALLOP_DEPTH_RATIO, MAX_WALL_THICKNESS, MIN_DIVIDER_THICKNESS, MIN_HEIGHT_UNITS, MIN_WALL_THICKNESS } from './constants';
import { decodeMesh, encodeMesh, type EncodedMesh } from './import';
import type { Align, BaseplateSpec, BinSpec, CornerSpec, ScallopSpec, ImportedSource, MeshData, Placement, Project, SpaceSpec } from './types';

/**
 * Project text. Pass the meshes of imported designs to make a file that can
 * be opened in another browser; without them only the designs' mesh ids are kept.
 */
export function serializeProject(project: Project, meshes?: ReadonlyMap<string, MeshData>): string {
  if (!meshes || meshes.size === 0) return JSON.stringify(project, null, 2);
  const encoded: Record<string, EncodedMesh> = {};
  for (const [id, mesh] of meshes) encoded[id] = encodeMesh(mesh);
  return JSON.stringify({ ...project, meshes: encoded }, null, 2);
}

type Obj = Record<string, unknown>;

function fail(path: string, rule: string): never {
  throw new Error(`${path} ${rule}`);
}

function obj(v: unknown, path: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'must be an object');
  return v as Obj;
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'must be an array');
  return v;
}

function str(o: Obj, key: string, path: string, nonEmpty = false): string {
  const v = o[key];
  if (typeof v !== 'string' || (nonEmpty && v === '')) fail(`${path}.${key}`, nonEmpty ? 'must be a non-empty string' : 'must be a string');
  return v;
}

function bool(o: Obj, key: string, path: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') fail(`${path}.${key}`, 'must be true or false');
  return v;
}

function int(o: Obj, key: string, path: string, min: number): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min) fail(`${path}.${key}`, `must be an integer >= ${min}`);
  return v;
}

function num(o: Obj, key: string, path: string, min: number, max = Infinity, minExclusive = false): number {
  const v = o[key];
  const bad = typeof v !== 'number' || !Number.isFinite(v) || (minExclusive ? v <= min : v < min) || v > max;
  if (bad) {
    const lower = minExclusive ? `> ${min}` : `>= ${min}`;
    fail(`${path}.${key}`, max === Infinity ? `must be a number ${lower}` : `must be a number ${lower} and <= ${max}`);
  }
  return v as number;
}

function align(o: Obj, key: string, path: string): Align {
  const v = o[key];
  if (v !== 'start' && v !== 'center' && v !== 'end') fail(`${path}.${key}`, 'must be "start", "center" or "end"');
  return v;
}

function dividers(o: Obj, key: string, path: string): number[] {
  const list = arr(o[key], `${path}.${key}`);
  let prev = 0;
  return list.map((v, i) => {
    if (typeof v !== 'number' || !(v > prev) || !(v < 1)) {
      fail(`${path}.${key}[${i}]`, 'must be a number between 0 and 1, greater than the one before it');
    }
    prev = v;
    return v;
  });
}

function parseSpace(v: unknown): SpaceSpec {
  const o = obj(v, 'space');
  return {
    name: str(o, 'name', 'space'),
    widthMm: num(o, 'widthMm', 'space', 0, Infinity, true),
    depthMm: num(o, 'depthMm', 'space', 0, Infinity, true),
    heightMm: num(o, 'heightMm', 'space', 0, Infinity, true),
    seatHeightMm: num(o, 'seatHeightMm', 'space', 0),
    alignX: align(o, 'alignX', 'space'),
    alignY: align(o, 'alignY', 'space'),
  };
}

function parseBaseplate(v: unknown): BaseplateSpec {
  // Files saved before the baseplate generator existed have no such entry.
  if (v === undefined) return { ...DEFAULT_BASEPLATE };
  const o = obj(v, 'baseplate');
  return { bedMm: num(o, 'bedMm', 'baseplate', MIN_BED_MM), fillLeftover: bool(o, 'fillLeftover', 'baseplate') };
}

function parseScallop(v: unknown, path: string): ScallopSpec {
  const o = obj(v, path);
  const startDepthRatio = num(o, 'startDepthRatio', path, 0, MAX_SCALLOP_DEPTH_RATIO);
  const middleDepthRatio = num(o, 'middleDepthRatio', path, 0, MAX_SCALLOP_DEPTH_RATIO);
  if (middleDepthRatio < startDepthRatio) fail(`${path}.middleDepthRatio`, 'must not be less than startDepthRatio');
  return { startDepthRatio, middleDepthRatio };
}

function parseCorners(v: unknown, path: string): CornerSpec {
  const o = obj(v, path);
  return { wallRadiusRatio: num(o, 'wallRadiusRatio', path, 0, 1), centreRadiusRatio: num(o, 'centreRadiusRatio', path, 0, 1) };
}

function parseBin(v: unknown, i: number): BinSpec {
  const path = `bins[${i}]`;
  const o = obj(v, path);
  const color = str(o, 'color', path);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(`${path}.color`, 'must be a #rrggbb colour');
  const imported = o.imported === undefined ? undefined : parseImported(o.imported, `${path}.imported`);
  return {
    id: str(o, 'id', path, true),
    name: str(o, 'name', path),
    widthUnits: int(o, 'widthUnits', path, 1),
    depthUnits: int(o, 'depthUnits', path, 1),
    heightUnits: int(o, 'heightUnits', path, imported ? 1 : MIN_HEIGHT_UNITS),
    stackingLip: bool(o, 'stackingLip', path),
    wallThickness: num(o, 'wallThickness', path, MIN_WALL_THICKNESS, MAX_WALL_THICKNESS),
    dividersX: dividers(o, 'dividersX', path),
    dividersY: dividers(o, 'dividersY', path),
    dividerHeightRatio: num(o, 'dividerHeightRatio', path, 0, 1, true),
    // Files saved before these options existed have no such entries: dividers as thick as the walls, sharp corners.
    ...(o.dividerThickness === undefined ? {} : { dividerThickness: num(o, 'dividerThickness', path, MIN_DIVIDER_THICKNESS, MAX_DIVIDER_THICKNESS) }),
    ...(o.compartmentCorners === undefined ? {} : { compartmentCorners: parseCorners(o.compartmentCorners, `${path}.compartmentCorners`) }),
    // Likewise no scallop entry means flat tops.
    ...(o.dividerScallop === undefined ? {} : { dividerScallop: parseScallop(o.dividerScallop, `${path}.dividerScallop`) }),
    color,
    ...(imported ? { imported } : {}),
  };
}

function parseImported(v: unknown, path: string): ImportedSource {
  const o = obj(v, path);
  const size = arr(o.sizeMm, `${path}.sizeMm`);
  if (size.length !== 3 || size.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n <= 0)) {
    fail(`${path}.sizeMm`, 'must be three numbers greater than 0');
  }
  return { meshId: str(o, 'meshId', path, true), fileName: str(o, 'fileName', path), sizeMm: size as [number, number, number] };
}

function parsePlacement(v: unknown, i: number): Placement {
  const path = `placements[${i}]`;
  const o = obj(v, path);
  return {
    id: str(o, 'id', path, true),
    binId: str(o, 'binId', path, true),
    col: int(o, 'col', path, Number.MIN_SAFE_INTEGER),
    row: int(o, 'row', path, Number.MIN_SAFE_INTEGER),
    rotated: bool(o, 'rotated', path),
    zUnits: int(o, 'zUnits', path, 0),
  };
}

function checkUnique(items: { id: string }[], name: string): void {
  const seen = new Set<string>();
  items.forEach((it, i) => {
    if (seen.has(it.id)) fail(`${name}[${i}].id`, `"${it.id}" is used twice`);
    seen.add(it.id);
  });
}

/** Parses and validates saved project text. Throws an Error naming the first thing that is wrong and where. */
export function parseProject(text: string): Project {
  return parseProjectFile(text).project;
}

/** Like parseProject, and also returns the meshes of imported designs when the text carries them. */
export function parseProjectFile(text: string): { project: Project; meshes: Map<string, MeshData> } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const o = obj(raw, 'project');
  if (o.version !== 1) {
    throw new Error(`project.version is ${JSON.stringify(o.version)}; this app only reads version 1`);
  }
  const bins = arr(o.bins, 'bins').map(parseBin);
  const placements = arr(o.placements, 'placements').map(parsePlacement);
  checkUnique(bins, 'bins');
  checkUnique(placements, 'placements');
  const meshes = new Map<string, MeshData>();
  if (o.meshes !== undefined) {
    for (const [id, value] of Object.entries(obj(o.meshes, 'meshes'))) {
      const path = `meshes[${JSON.stringify(id)}]`;
      const m = obj(value, path);
      meshes.set(id, decodeMesh({ positions: str(m, 'positions', path), indices: str(m, 'indices', path) }, path));
    }
  }
  return { project: { version: 1, space: parseSpace(o.space), baseplate: parseBaseplate(o.baseplate), bins, placements }, meshes };
}
