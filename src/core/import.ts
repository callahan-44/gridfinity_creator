// Reading other people's bins: STL and 3MF files become meshes the planner can place.
import { unzipSync } from 'fflate';
import { GRID_PITCH, LIP_HEIGHT, UNIT_HEIGHT } from './constants';
import type { MeshData } from './types';

/** A file bigger than this in triangles is almost certainly not a bin, and would make the 3D view crawl. */
export const MAX_IMPORT_TRIANGLES = 500_000;
/** A 3MF project can hold many objects; more than this is treated as a mistake rather than imported. */
export const MAX_MODELS_PER_FILE = 24;

export interface ImportedModel {
  /** A name for the design, taken from the file name. */
  name: string;
  /** Centred on its footprint in XY with its lowest point at z = 0, in millimetres. */
  mesh: MeshData;
  /** Bounding box size in mm: X, Y, Z. */
  sizeMm: [number, number, number];
}

export interface SuggestedBin {
  widthUnits: number;
  depthUnits: number;
  heightUnits: number;
  stackingLip: boolean;
}

/**
 * Best guess at the grid footprint and height of an imported bin from its
 * bounding box. A bin is about 0.5 mm smaller than its cells, so up to 1 mm of
 * overshoot still counts as the smaller size. A height of N*7 + 4.4 mm is
 * read as an N-unit bin with a stacking lip; anything else is rounded up to
 * whole units without one, so the planner never underestimates its height.
 */
export function suggestBin(sizeMm: readonly [number, number, number]): SuggestedBin {
  const cells = (mm: number) => Math.max(1, Math.ceil((mm - 1) / GRID_PITCH));
  const lipped = (sizeMm[2] - LIP_HEIGHT) / UNIT_HEIGHT;
  const hasLip = Math.round(lipped) >= 1 && Math.abs(lipped - Math.round(lipped)) < 0.06;
  return {
    widthUnits: cells(sizeMm[0]),
    depthUnits: cells(sizeMm[1]),
    heightUnits: hasLip ? Math.round(lipped) : Math.max(1, Math.ceil((sizeMm[2] - 0.35) / UNIT_HEIGHT)),
    stackingLip: hasLip,
  };
}

// ---------- shared mesh helpers ----------

/** Collects triangles given as loose corner points, merging corners that coincide. */
class MeshBuilder {
  private positions: number[] = [];
  private indices: number[] = [];
  private lookup = new Map<string, number>();

  private vertex(x: number, y: number, z: number): number {
    // 1/10000 mm is far below anything a printer resolves, and merges the
    // repeated corners an STL stores for every triangle.
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let i = this.lookup.get(key);
    if (i === undefined) {
      i = this.positions.length / 3;
      this.positions.push(x, y, z);
      this.lookup.set(key, i);
    }
    return i;
  }

  triangle(p: ArrayLike<number>, o = 0): void {
    const a = this.vertex(p[o]!, p[o + 1]!, p[o + 2]!);
    const b = this.vertex(p[o + 3]!, p[o + 4]!, p[o + 5]!);
    const c = this.vertex(p[o + 6]!, p[o + 7]!, p[o + 8]!);
    if (a !== b && b !== c && a !== c) this.indices.push(a, b, c); // drop zero-area slivers
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  build(): MeshData {
    return { positions: new Float32Array(this.positions), indices: new Uint32Array(this.indices) };
  }
}

function tooBig(what: string, triangles: number): never {
  throw new Error(`${what} has ${triangles.toLocaleString('en-US')} triangles; the limit is ${MAX_IMPORT_TRIANGLES.toLocaleString('en-US')}`);
}

/** Moves a mesh so its footprint is centred on the origin and it stands on z = 0, and reports its size. */
function normalise(mesh: MeshData, what: string): { mesh: MeshData; sizeMm: [number, number, number] } {
  const p = mesh.positions;
  if (mesh.indices.length === 0 || p.length === 0) throw new Error(`${what} contains no triangles`);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const v = p[i]!;
    if (!Number.isFinite(v)) throw new Error(`${what} contains a coordinate that is not a number`);
    const axis = i % 3;
    if (v < min[axis]!) min[axis] = v;
    if (v > max[axis]!) max[axis] = v;
  }
  // A saved project requires a real size on every axis, so a flat shape is
  // refused here rather than accepted and then failing to load next time.
  if (max.some((v, axis) => !(v - min[axis]! > 0))) throw new Error(`${what} is flat: it has no thickness in at least one direction`);
  const shift = [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, min[2]!];
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) out[i] = p[i]! - shift[i % 3]!;
  return { mesh: { positions: out, indices: mesh.indices }, sizeMm: [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] };
}

/**
 * How far, in radians, a model's walls are turned away from the X and Y axes,
 * from -45 to +45 degrees. 0 when the walls are already square or the shape has
 * no clear wall direction (a round pot).
 *
 * People often turn a long bin diagonally to fit a print bed before saving,
 * and such a file would otherwise sit at an angle on the grid and look two
 * cells too big. Each upright triangle votes with its area for the direction
 * it faces; multiplying the angle by four makes all four sides of a box vote
 * together, while the rounded corners face every way and cancel out.
 */
export function wallTurn(mesh: MeshData): number {
  const p = mesh.positions;
  const t = mesh.indices;
  let sumCos = 0, sumSin = 0, total = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i]! * 3, b = t[i + 1]! * 3, c = t[i + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area = Math.hypot(nx, ny, nz); // twice the triangle's area, which is fine for a weight
    if (!(area > 0) || Math.abs(nz) > 0.1 * area) continue; // floors, chamfers and slopes say nothing about the turn
    const angle = 4 * Math.atan2(ny, nx);
    sumCos += area * Math.cos(angle);
    sumSin += area * Math.sin(angle);
    total += area;
  }
  // Below this the walls do not agree on a direction, so any answer would be noise.
  if (total === 0 || Math.hypot(sumCos, sumSin) < 0.3 * total) return 0;
  return Math.atan2(sumSin, sumCos) / 4;
}

/** Turns a mesh about the vertical axis so its walls run along X and Y. */
function squareToGrid(mesh: MeshData): MeshData {
  const turn = wallTurn(mesh);
  // A file that is already square is left exactly as it was, with no rounding added.
  if (Math.abs(turn) < 1e-4) return mesh;
  const cos = Math.cos(-turn), sin = Math.sin(-turn);
  const out = new Float32Array(mesh.positions);
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i]!, y = out[i + 1]!;
    out[i] = x * cos - y * sin;
    out[i + 1] = x * sin + y * cos;
  }
  return { positions: out, indices: mesh.indices };
}

// ---------- STL ----------

export function parseStl(bytes: Uint8Array): MeshData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const builder = new MeshBuilder();
  // A binary STL is an 80-byte header, a triangle count, then 50 bytes per
  // triangle. Checking the length is the reliable test: binary files often
  // start with the word "solid" just like text ones.
  const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : -1;
  if (count >= 0 && bytes.byteLength === 84 + count * 50) {
    if (count > MAX_IMPORT_TRIANGLES) tooBig('The STL', count);
    const corner = new Float32Array(9);
    for (let t = 0; t < count; t++) {
      const base = 84 + t * 50 + 12; // skip the stored normal
      for (let k = 0; k < 9; k++) corner[k] = view.getFloat32(base + k * 4, true);
      builder.triangle(corner);
    }
    return builder.build();
  }
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*solid\b/.test(text)) throw new Error('This is neither a binary STL (its length does not match its triangle count) nor a text STL');
  const coords: number[] = [];
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) coords.push(Number(m[1]), Number(m[2]), Number(m[3]));
  if (coords.length % 9 !== 0) throw new Error('The text STL has a triangle with fewer than three corners');
  if (coords.length / 9 > MAX_IMPORT_TRIANGLES) tooBig('The STL', coords.length / 9);
  for (let o = 0; o < coords.length; o += 9) builder.triangle(coords, o);
  return builder.build();
}

// ---------- 3MF ----------

/** A 3MF transform: 12 numbers, row-major 4x3, applied to row vectors (x' = x*m0 + y*m3 + z*m6 + m9). */
type Matrix = number[];
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseMatrix(text: string | undefined, where: string): Matrix {
  if (!text) return IDENTITY;
  const m = text.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || m.some((v) => !Number.isFinite(v))) throw new Error(`${where} has a transform that is not 12 numbers`);
  return m;
}

/** The transform that applies `first`, then `second`. */
function compose(first: Matrix, second: Matrix): Matrix {
  const out: number[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      let v = row === 3 ? second[9 + col]! : 0;
      for (let k = 0; k < 3; k++) v += first[row * 3 + k]! * second[k * 3 + col]!;
      out.push(v);
    }
  }
  return out;
}

function attrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  // Namespace prefixes vary between slicers (p:path, pr:path), so only the local name is kept.
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) out.set(m[1]!.replace(/^.*:/, ''), m[2]!);
  return out;
}

interface ModelObject {
  /** 3MF object type; anything but "model" (supports and the like) is not part of the bin. */
  type: string;
  vertices?: Float32Array;
  triangles?: Uint32Array;
  components: { path: string; objectId: string; transform: Matrix }[];
}

interface ModelFile {
  objects: Map<string, ModelObject>;
  items: { path: string; objectId: string; transform: Matrix }[];
  /** Millimetres per file unit. */
  scale: number;
}

const UNIT_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

function parseModelFile(text: string, ownPath: string): ModelFile {
  const modelTag = /<model\b[^>]*>/.exec(text)?.[0];
  if (!modelTag) throw new Error(`${ownPath} is not a 3MF model part (no <model> element)`);
  const unit = attrs(modelTag).get('unit') ?? 'millimeter';
  const scale = UNIT_MM[unit];
  if (scale === undefined) throw new Error(`${ownPath} uses the unknown unit "${unit}"`);
  const refPath = (a: Map<string, string>) => (a.get('path') ?? ownPath).replace(/^\//, '');

  const objects = new Map<string, ModelObject>();
  for (const m of text.matchAll(/<object\b([^>]*?)(?:\/>|>([\s\S]*?)<\/object>)/g)) {
    const objectAttrs = attrs(m[1]!);
    const id = objectAttrs.get('id');
    if (id === undefined) throw new Error(`${ownPath} has an object without an id`);
    const body = m[2] ?? '';
    const object: ModelObject = { type: objectAttrs.get('type') ?? 'model', components: [] };
    const verts: number[] = [];
    for (const v of body.matchAll(/<vertex\b([^>]*)\/?>/g)) {
      const a = attrs(v[1]!);
      verts.push(Number(a.get('x')), Number(a.get('y')), Number(a.get('z')));
    }
    if (verts.length > 0) {
      const tris: number[] = [];
      for (const t of body.matchAll(/<triangle\b([^>]*)\/?>/g)) {
        const a = attrs(t[1]!);
        tris.push(Number(a.get('v1')), Number(a.get('v2')), Number(a.get('v3')));
      }
      const count = verts.length / 3;
      if (tris.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) throw new Error(`${ownPath} object ${id} has a triangle that points at a missing vertex`);
      object.vertices = new Float32Array(verts);
      object.triangles = new Uint32Array(tris);
    }
    for (const c of body.matchAll(/<component\b([^>]*)\/?>/g)) {
      const a = attrs(c[1]!);
      const objectId = a.get('objectid');
      if (objectId === undefined) throw new Error(`${ownPath} object ${id} has a component without an objectid`);
      object.components.push({ path: refPath(a), objectId, transform: parseMatrix(a.get('transform'), `${ownPath} object ${id}`) });
    }
    objects.set(id, object);
  }

  const items: ModelFile['items'] = [];
  const build = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(text)?.[1] ?? '';
  for (const m of build.matchAll(/<item\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]!);
    const objectId = a.get('objectid');
    if (objectId === undefined) throw new Error(`${ownPath} has a build item without an objectid`);
    if (a.get('printable') === '0') continue; // hidden in the slicer, so not something to place
    items.push({ path: refPath(a), objectId, transform: parseMatrix(a.get('transform'), `${ownPath} build item`) });
  }
  return { objects, items, scale };
}

/**
 * Describes a transform up to where the object sits on the plate and how it
 * is turned about the vertical axis. Two copies that differ only in those
 * are the same bin, since the planner can turn a bin itself; a copy tipped on
 * its side or scaled is a different object.
 */
function turnSignature(m: Matrix): string {
  const xyScale = m[0]! ** 2 + m[1]! ** 2 + m[3]! ** 2 + m[4]! ** 2;
  const xyArea = m[0]! * m[4]! - m[1]! * m[3]!;
  return [m[2]!, m[5]!, m[6]!, m[7]!, m[8]!, xyScale, xyArea].map((v) => v.toFixed(3)).join(',');
}

/** Every distinct printable object in a 3MF, each as its own mesh. */
export function parse3mf(bytes: Uint8Array): MeshData[] {
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(bytes, { filter: (f) => /\.(model|rels|config)$/i.test(f.name) });
  } catch (e) {
    throw new Error(`The 3MF could not be unzipped: ${e instanceof Error ? e.message : String(e)}`);
  }
  const decoder = new TextDecoder();
  const rels = zip['_rels/.rels'] ? decoder.decode(zip['_rels/.rels']) : '';
  let rootPath = '3D/3dmodel.model';
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]!);
    if (a.get('Type')?.endsWith('/3dmodel') && a.get('Target')) rootPath = a.get('Target')!.replace(/^\//, '');
  }
  const files = new Map<string, ModelFile>();
  const file = (path: string): ModelFile => {
    let f = files.get(path);
    if (!f) {
      const raw = zip[path];
      if (!raw) throw new Error(`The 3MF refers to "${path}", which is not in the archive`);
      f = parseModelFile(decoder.decode(raw), path);
      files.set(path, f);
    }
    return f;
  };

  // Bambu Studio and OrcaSlicer store modifier and negative volumes as
  // ordinary mesh objects and mark them only in their own settings file.
  // Those shapes are not part of the bin and would distort its size.
  const notSolid = new Set<string>();
  const settings = zip['Metadata/model_settings.config'];
  if (settings) {
    for (const m of decoder.decode(settings).matchAll(/<part\b([^>]*)>/g)) {
      const a = attrs(m[1]!);
      const subtype = a.get('subtype');
      if (a.get('id') !== undefined && subtype !== undefined && subtype !== 'normal_part') notSolid.add(a.get('id')!);
    }
  }

  const root = file(rootPath);
  if (root.items.length === 0) throw new Error('The 3MF has nothing printable on its build plate');
  const seen = new Set<string>();
  const meshes: MeshData[] = [];

  for (const item of root.items) {
    const builder = new MeshBuilder();
    let signature = '';
    const corner = new Float32Array(9);
    const add = (path: string, objectId: string, transform: Matrix, depth: number) => {
      if (depth > 16) throw new Error('The 3MF has objects nested more than 16 deep, which suggests a loop');
      const source = file(path);
      const object = source.objects.get(objectId);
      if (!object) throw new Error(`The 3MF refers to object ${objectId} in "${path}", which does not exist`);
      if (object.type !== 'model' || (depth > 0 && notSolid.has(objectId))) return;
      if (object.vertices && object.triangles) {
        signature += `${path}#${objectId}@${turnSignature(transform)};`;
        const v = object.vertices;
        const t = object.triangles;
        if (builder.triangleCount + t.length / 3 > MAX_IMPORT_TRIANGLES) tooBig('An object in the 3MF', builder.triangleCount + t.length / 3);
        for (let i = 0; i < t.length; i += 3) {
          for (let k = 0; k < 3; k++) {
            const o = t[i + k]! * 3;
            const x = v[o]!, y = v[o + 1]!, z = v[o + 2]!;
            for (let col = 0; col < 3; col++) {
              corner[k * 3 + col] = (x * transform[col]! + y * transform[3 + col]! + z * transform[6 + col]! + transform[9 + col]!) * source.scale;
            }
          }
          builder.triangle(corner);
        }
      }
      for (const c of object.components) add(c.path, c.objectId, compose(c.transform, transform), depth + 1);
    };
    add(item.path, item.objectId, item.transform, 0);
    if (builder.triangleCount === 0 || seen.has(signature)) continue; // empty, or a copy of one already taken
    seen.add(signature);
    meshes.push(builder.build());
  }
  if (meshes.length === 0) throw new Error('The 3MF has no objects with triangles');
  if (meshes.length > MAX_MODELS_PER_FILE) {
    throw new Error(`The 3MF holds ${meshes.length} different objects; the limit is ${MAX_MODELS_PER_FILE}. Export the bins you want as separate files.`);
  }
  return meshes;
}

// ---------- entry point ----------

/**
 * Reads an STL or 3MF and returns the models in it, ready to place. The file
 * must already be the right way up (Z up, as it would print) and in millimetres.
 * A model saved turned on the print bed is squared up to the grid.
 */
export function importModelFile(fileName: string, bytes: Uint8Array): ImportedModel[] {
  const stem = fileName.replace(/\.[^.]+$/, '').trim() || 'Imported bin';
  const kind = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  let raw: MeshData[];
  try {
    if (kind === 'stl') raw = [parseStl(bytes)];
    else if (kind === '3mf') raw = parse3mf(bytes);
    else throw new Error('Only .stl and .3mf files can be imported');
  } catch (e) {
    throw new Error(`Could not import "${fileName}": ${e instanceof Error ? e.message : String(e)}`);
  }
  return raw.map((mesh, i) => {
    const name = raw.length > 1 ? `${stem} ${i + 1}` : stem;
    return { name, ...normalise(squareToGrid(mesh), `"${fileName}"`) };
  });
}

// ---------- storing meshes as text in a project file ----------

export interface EncodedMesh {
  positions: string;
  indices: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // Building the string in slices avoids the argument limit of String.fromCharCode.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string, where: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new Error(`${where} is not valid base64`);
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Base64 of the little-endian float and index buffers. */
export function encodeMesh(mesh: MeshData): EncodedMesh {
  return {
    positions: toBase64(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength)),
    indices: toBase64(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength)),
  };
}

/** Reverses encodeMesh and checks the result is a usable mesh. `where` names it in error messages. */
export function decodeMesh(encoded: EncodedMesh, where: string): MeshData {
  const p = fromBase64(encoded.positions, `${where}.positions`);
  const t = fromBase64(encoded.indices, `${where}.indices`);
  if (p.length === 0 || p.length % 12 !== 0) throw new Error(`${where}.positions must hold whole xyz triples of 4-byte numbers`);
  if (t.length === 0 || t.length % 12 !== 0) throw new Error(`${where}.indices must hold whole triangles of 4-byte indices`);
  const positions = new Float32Array(p.buffer.slice(0));
  const indices = new Uint32Array(t.buffer.slice(0));
  if (positions.some((v) => !Number.isFinite(v))) throw new Error(`${where}.positions contains a value that is not a number`);
  const count = positions.length / 3;
  if (indices.some((i) => i >= count)) throw new Error(`${where}.indices points at a vertex that does not exist`);
  return { positions, indices };
}
