// Lazy, shared initialisation of the manifold-3d WASM kernel.
//
// No locateFile is passed on purpose. manifold.js finds its binary with
// `new URL('manifold.wasm', import.meta.url)`, which works unchanged in all
// three places this code runs:
// - Node / vitest: manifold-3d is loaded from node_modules as a native ES
//   module, so import.meta.url is a file: URL and the loader reads the file.
// - Vite dev: manifold-3d is excluded from dependency pre-bundling (see
//   vite.config.ts), so the URL resolves next to the served manifold.js.
// - Vite build: Vite rewrites `new URL(..., import.meta.url)` into an emitted
//   hashed asset.
// A `?url` import would only work under Vite, so it is avoided.
import Module from 'manifold-3d';
import type { ManifoldToplevel } from 'manifold-3d';

let kernel: Promise<ManifoldToplevel> | undefined;

export function getKernel(): Promise<ManifoldToplevel> {
  if (!kernel) {
    kernel = Module()
      .then((wasm) => {
        wasm.setup();
        return wasm;
      })
      .catch((err: unknown) => {
        // Forget the failed attempt so a later call can retry (for example
        // after a transient network error fetching the .wasm in the browser).
        kernel = undefined;
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(`Could not load the manifold-3d geometry kernel (manifold.wasm): ${reason}`, { cause: err });
      });
  }
  return kernel;
}
