// Public geometry API. The UI imports only from this file.
import type { BaseplatePiece } from '../baseplate';
import type { BinSpec, MeshData } from '../types';
import { buildBaseplateManifold } from './baseplate';
import { buildBinManifold } from './bin';
import { meshTo3mf, meshToStl } from './export';
import { findImportedMesh } from './imported';
import { getKernel } from './kernel';
import { toMeshData } from './mesh';
import { validateBinSpec } from './validate';

/** Builds the printable solid for a bin. Origin: footprint centre in XY, foot bottom at z = 0, Z up. */
export async function buildBinMesh(spec: BinSpec): Promise<MeshData> {
  validateBinSpec(spec);
  if (spec.imported) {
    const mesh = await findImportedMesh(spec.imported.meshId);
    if (!mesh) {
      throw new Error(`The model for "${spec.name}" (${spec.imported.fileName}) is not stored in this browser. Import ${spec.imported.fileName} again to restore it.`);
    }
    return mesh;
  }
  const wasm = await getKernel();
  const solid = buildBinManifold(wasm, spec);
  try {
    return toMeshData(solid);
  } finally {
    solid.delete();
  }
}

export { SOCKET_HEIGHT } from './baseplate';

/**
 * Builds one baseplate piece. Origin: centre of the piece in XY, underside at
 * z = 0. `floorMm` is the solid material under the sockets (0 for an open frame).
 */
export async function buildBaseplateMesh(piece: BaseplatePiece, floorMm: number): Promise<MeshData> {
  const wasm = await getKernel();
  const solid = buildBaseplateManifold(wasm, piece, floorMm);
  try {
    return toMeshData(solid);
  } finally {
    solid.delete();
  }
}

/** A baseplate piece as a 3MF or binary STL file, lying on the bed. */
export async function exportBaseplate(piece: BaseplatePiece, floorMm: number, kind: '3mf' | 'stl', name: string): Promise<Uint8Array> {
  const mesh = await buildBaseplateMesh(piece, floorMm);
  return kind === '3mf' ? meshTo3mf(mesh, name) : meshToStl(mesh, name);
}

/** A 3MF file (zip bytes) containing the bin, sitting on the bed, in millimetres. */
export async function exportBin3mf(spec: BinSpec): Promise<Uint8Array> {
  // The mesh already has its foot bottom at z = 0, so it sits on the bed as is.
  return meshTo3mf(await buildBinMesh(spec), spec.name);
}

/** A binary STL of the bin. */
export async function exportBinStl(spec: BinSpec): Promise<Uint8Array> {
  return meshToStl(await buildBinMesh(spec), spec.name);
}
