import { DEFAULT_WALL_THICKNESS } from '../core/constants';
import { findImportedMesh } from '../core/geometry/imported';
import { importModelFile, suggestBin, type ImportedModel } from '../core/import';
import type { BinSpec } from '../core/types';
import { h } from './dom';
import { toast } from './feedback';
import { storeMesh } from './meshlib';
import { edit, getProject } from './store';

const COLOURS = ['#7d8894', '#8e7cc3', '#5b9aa0', '#b5838d', '#a3a380', '#6d98ba'];

/**
 * Reads STL and 3MF files and adds each model in them as a bin design.
 * Returns the ids of the designs added; problems are shown per file.
 */
export async function importFiles(files: File[]): Promise<{ added: string[]; repaired: string[] }> {
  const added: BinSpec[] = [];
  const repaired: string[] = [];
  for (const file of files) {
    try {
      const models = importModelFile(file.name, new Uint8Array(await file.arrayBuffer()));
      for (const model of models) {
        // A design that came from this file but whose model is no longer in
        // the browser (cleared storage, or a project file saved without it)
        // gets its model back, so its placements work again.
        const orphans = await designsMissingThisModel(file.name, model.sizeMm);
        if (orphans.length > 0) {
          for (const meshId of new Set(orphans.map((b) => b.imported!.meshId))) store(meshId, model);
          repaired.push(...orphans.map((b) => b.name));
          continue;
        }
        const meshId = crypto.randomUUID();
        store(meshId, model);
        added.push({
          id: crypto.randomUUID(),
          name: model.name,
          ...suggestBin(model.sizeMm),
          wallThickness: DEFAULT_WALL_THICKNESS,
          dividersX: [],
          dividersY: [],
          dividerHeightRatio: 1,
          color: COLOURS[(getProject().bins.length + added.length) % COLOURS.length]!,
          imported: { meshId, fileName: file.name, sizeMm: model.sizeMm },
        });
      }
    } catch (e) {
      console.error(`Import of ${file.name} failed`, e);
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  }
  if (added.length > 0) {
    edit((p) => p.bins.push(...added));
    const sizes = added.map((b) => `${b.name} (${b.widthUnits}x${b.depthUnits}x${b.heightUnits}U${b.stackingLip ? ', lip' : ''})`);
    toast(`Imported ${sizes.join(', ')}. Check the size in the Bin designer if it looks wrong.`);
  }
  if (repaired.length > 0) toast(`Restored the model for ${repaired.map((n) => `"${n}"`).join(', ')}.`);
  return { added: added.map((b) => b.id), repaired };
}

function store(meshId: string, model: ImportedModel): void {
  storeMesh(meshId, model.mesh).catch((e) => {
    console.error(e);
    toast(`"${model.name}" was imported but could not be kept in browser storage (${e instanceof Error ? e.message : String(e)}). Use Save file to keep it.`, 'error');
  });
}

async function designsMissingThisModel(fileName: string, sizeMm: readonly number[]): Promise<BinSpec[]> {
  const sameSize = (b: BinSpec) => b.imported!.sizeMm.every((v, i) => Math.abs(v - sizeMm[i]!) < 0.01);
  const out: BinSpec[] = [];
  for (const b of getProject().bins) {
    if (b.imported?.fileName !== fileName || !sameSize(b)) continue;
    if (!(await findImportedMesh(b.imported.meshId))) out.push(b);
  }
  return out;
}

/** A button that opens a file picker for STL and 3MF files and imports what is chosen. `onImported` gets the new design ids, which is empty when the import only restored models. */
export function importButton(onImported: (binIds: string[]) => void): HTMLElement {
  const input = h('input', { type: 'file', accept: '.stl,.3mf', multiple: true, hidden: true });
  input.addEventListener('change', async () => {
    const files = [...(input.files ?? [])];
    input.value = ''; // so the same file can be chosen again
    if (files.length === 0) return;
    const { added, repaired } = await importFiles(files);
    // A repair changes no design, so the views are told to redraw either way.
    if (added.length > 0 || repaired.length > 0) onImported(added);
  });
  return h('span', {}, h('button', { title: 'Add bins from STL or 3MF files', onClick: () => input.click() }, 'Import STL / 3MF'), input);
}
