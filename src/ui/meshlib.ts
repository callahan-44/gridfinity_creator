import { findImportedMesh, registerImportedMesh, setImportedMeshFallback } from '../core/geometry/imported';
import type { MeshData, Project } from '../core/types';

// Imported bins' triangles live in the browser's IndexedDB rather than in the
// project: localStorage, where the project autosaves, is too small for meshes,
// and the undo history would otherwise copy every mesh on every edit.

const DB_NAME = 'gridfinity';
const STORE = 'meshes';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Could not open the browser database for imported models: ${request.error?.message ?? 'unknown error'}`));
  });
  // A failed open is not remembered, so a later import can try again.
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>, what: string): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = op(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(new Error(`${what}: ${tx.error?.message ?? request.error?.message ?? 'unknown error'}`));
  }));
}

/** Connects the geometry code to the browser database. Call once at startup. */
export function initMeshLibrary(): void {
  setImportedMeshFallback(async (meshId) => {
    try {
      return await run<MeshData | undefined>('readonly', (s) => s.get(meshId), `Could not read imported model ${meshId} from the browser database`);
    } catch (e) {
      console.error(e);
      return undefined;
    }
  });
}

/**
 * Makes a mesh usable now and keeps it for later visits. The mesh is usable
 * as soon as this is called; the promise reports whether it was also saved.
 */
export function storeMesh(meshId: string, mesh: MeshData): Promise<void> {
  registerImportedMesh(meshId, mesh);
  return run('readwrite', (s) => s.put(mesh, meshId), `Could not save imported model ${meshId} in the browser database`).then(() => undefined);
}

/** The meshes a project's imported designs need, for writing into a project file. Missing ones are reported, not skipped silently. */
export async function meshesFor(project: Project): Promise<{ meshes: Map<string, MeshData>; missing: string[] }> {
  const meshes = new Map<string, MeshData>();
  const missing: string[] = [];
  for (const bin of project.bins) {
    const id = bin.imported?.meshId;
    if (!id || meshes.has(id)) continue;
    const mesh = await findImportedMesh(id);
    if (mesh) meshes.set(id, mesh);
    else missing.push(bin.name);
  }
  return { meshes, missing };
}
