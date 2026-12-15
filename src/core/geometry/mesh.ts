import type { Manifold } from 'manifold-3d';
import type { MeshData } from '../types';

/**
 * Copies a Manifold's triangles out of WASM memory. Positions only: the bin
 * carries no vertex properties, but any that appear are dropped and any
 * property-split vertices are merged back so the mesh stays watertight.
 */
export function toMeshData(m: Manifold): MeshData {
  const mesh = m.getMesh();
  const { numProp, vertProperties, triVerts, mergeFromVert, mergeToVert } = mesh;
  const numVert = vertProperties.length / numProp;

  const remap = new Uint32Array(numVert);
  for (let i = 0; i < numVert; i++) remap[i] = i;
  for (let i = 0; i < mergeFromVert.length; i++) remap[mergeFromVert[i]!] = mergeToVert[i]!;

  // Compact to the vertices still referenced after merging.
  const newIndex = new Int32Array(numVert).fill(-1);
  let count = 0;
  const indices = new Uint32Array(triVerts.length);
  for (let i = 0; i < triVerts.length; i++) {
    const v = remap[triVerts[i]!]!;
    if (newIndex[v] === -1) newIndex[v] = count++;
    indices[i] = newIndex[v]!;
  }
  const positions = new Float32Array(count * 3);
  for (let v = 0; v < numVert; v++) {
    const n = newIndex[v]!;
    if (n < 0) continue;
    positions[n * 3] = vertProperties[v * numProp]!;
    positions[n * 3 + 1] = vertProperties[v * numProp + 1]!;
    positions[n * 3 + 2] = vertProperties[v * numProp + 2]!;
  }
  return { positions, indices };
}
