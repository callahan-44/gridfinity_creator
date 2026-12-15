import type * as THREE from 'three';
import { buildBinMesh } from '../core/geometry';
import type { BinSpec } from '../core/types';
import { toGeometry } from './view3d';

/** Only fields that change the shape; name, colour and id must not trigger a rebuild. */
export function geometryKey(b: BinSpec): string {
  if (b.imported) return `imported:${b.imported.meshId}`; // the triangles are fixed; unit edits only change how it is planned
  return JSON.stringify([b.widthUnits, b.depthUnits, b.heightUnits, b.stackingLip, b.wallThickness, b.dividersX, b.dividersY, b.dividerHeightRatio, b.dividerScallop ?? null, b.dividerThickness ?? null, b.compartmentCorners ?? null]);
}

const cache = new Map<string, Promise<THREE.BufferGeometry>>();

/** Shared geometry per distinct shape, so many placements of one design cost one mesh. */
export function cachedGeometry(spec: BinSpec): Promise<THREE.BufferGeometry> {
  const key = geometryKey(spec);
  let p = cache.get(key);
  if (!p) {
    p = buildBinMesh(spec).then(toGeometry);
    p.catch(() => cache.delete(key)); // let a later attempt retry
    cache.set(key, p);
  }
  return p;
}

/** Frees geometries no design uses any more. Call after the set of designs changes. */
export function pruneGeometry(inUse: Set<string>): void {
  for (const [key, p] of cache) {
    if (inUse.has(key)) continue;
    cache.delete(key);
    p.then((g) => g.dispose()).catch(() => {});
  }
}
