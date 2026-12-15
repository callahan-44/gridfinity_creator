import type { MeshData } from '../types';

// Imported bins keep their triangles outside the project (which only stores
// a mesh id) so that undo history and autosave stay small. This module is
// where the geometry code finds those triangles.

const inMemory = new Map<string, MeshData>();
let fallback: ((meshId: string) => Promise<MeshData | undefined>) | null = null;

/** Makes a mesh available to buildBinMesh under an id. */
export function registerImportedMesh(meshId: string, mesh: MeshData): void {
  inMemory.set(meshId, mesh);
}

/** Where to look for meshes that are not registered yet, such as the browser's database after a reload. */
export function setImportedMeshFallback(lookup: (meshId: string) => Promise<MeshData | undefined>): void {
  fallback = lookup;
}

export async function findImportedMesh(meshId: string): Promise<MeshData | undefined> {
  const known = inMemory.get(meshId);
  if (known) return known;
  const found = await fallback?.(meshId);
  if (found) inMemory.set(meshId, found);
  return found;
}
