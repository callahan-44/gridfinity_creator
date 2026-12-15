import './styles.css';
import { parseProject, parseProjectFile, serializeProject } from './core/storage';
import type { Project } from './core/types';
import { createDesigner } from './ui/designer';
import { downloadBlob, sanitizeFilename } from './ui/dom';
import { banner, confirmDialog, toast } from './ui/feedback';
import { initMeshLibrary, meshesFor, storeMesh } from './ui/meshlib';
import { createPlanner } from './ui/planner';
import { canRedo, canUndo, getProject, initStore, redo, subscribe, undo, update } from './ui/store';
import { starterProject } from './ui/starter';

const STORAGE_KEY = 'gridfinity.project';
const CORRUPT_KEY = 'gridfinity.project.unreadable';

function loadInitial(): Project {
  let text: string | null = null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    console.error('Could not read saved project from localStorage', e);
    banner(`Browser storage is unavailable (${e instanceof Error ? e.message : String(e)}); changes will not be saved automatically. Use Save file.`);
    return starterProject();
  }
  if (text === null) return starterProject();
  try {
    return parseProject(text);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error('Saved project could not be read', e);
    try {
      localStorage.setItem(CORRUPT_KEY, text);
    } catch (e2) {
      console.error('Could not keep the unreadable project text either', e2);
    }
    banner(`The saved project could not be read (${why}). Started a new project; the old text is kept in browser storage under "${CORRUPT_KEY}".`);
    return starterProject();
  }
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html is missing #${id}`);
  return el as T;
};

initMeshLibrary();
initStore(loadInitial());

const designer = createDesigner($('view-designer'));
const planner = createPlanner($('view-planner'));

function showTab(which: 'designer' | 'planner') {
  $('view-designer').hidden = which !== 'designer';
  $('view-planner').hidden = which !== 'planner';
  $('tab-designer').classList.toggle('on', which === 'designer');
  $('tab-planner').classList.toggle('on', which === 'planner');
  designer.setActive(which === 'designer');
  planner.setActive(which === 'planner');
}
$('tab-designer').addEventListener('click', () => showTab('designer'));
$('tab-planner').addEventListener('click', () => showTab('planner'));
showTab('designer');

// ---- autosave ----
let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(STORAGE_KEY, serializeProject(getProject()));
  } catch (e) {
    console.error('Autosave to localStorage failed', e);
    toast(`Autosave failed: ${e instanceof Error ? e.message : String(e)}. Use Save file to keep your work.`, 'error');
  }
}
subscribe(() => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 400);
});
window.addEventListener('beforeunload', () => {
  if (saveTimer) saveNow();
});

// ---- undo / redo ----
const undoBtn = $<HTMLButtonElement>('btn-undo');
const redoBtn = $<HTMLButtonElement>('btn-redo');
function syncHistoryButtons() {
  undoBtn.disabled = !canUndo();
  redoBtn.disabled = !canRedo();
}
subscribe(syncHistoryButtons);
syncHistoryButtons();
function doUndoRedo(fn: () => void) {
  // A focused input would keep showing its old text after the project changes under it.
  (document.activeElement as HTMLElement | null)?.blur?.();
  fn();
}
undoBtn.addEventListener('click', () => doUndoRedo(undo));
redoBtn.addEventListener('click', () => doUndoRedo(redo));
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector('.overlay')) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) {
    e.preventDefault();
    doUndoRedo(undo);
  } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
    e.preventDefault();
    doUndoRedo(redo);
  }
});

// ---- files ----
$('btn-save').addEventListener('click', async () => {
  const p = getProject();
  // The file carries the triangles of imported bins so it opens anywhere.
  const { meshes, missing } = await meshesFor(p);
  downloadBlob(serializeProject(p, meshes), `${sanitizeFilename(p.space.name || 'project')}.gridfinity.json`, 'application/json');
  if (missing.length > 0) toast(`Saved, but the models for ${[...new Set(missing)].map((n) => `"${n}"`).join(', ')} are not in this browser and are not in the file. Import them again.`, 'error');
});
const fileInput = $<HTMLInputElement>('file-input');
$('btn-open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    const { project, meshes } = parseProjectFile(await file.text());
    for (const [id, mesh] of meshes) {
      storeMesh(id, mesh).catch((e) => {
        console.error(e);
        toast(`An imported model from ${file.name} could not be kept in browser storage: ${e instanceof Error ? e.message : String(e)}`, 'error');
      });
    }
    update(project);
    const { missing } = await meshesFor(project);
    if (missing.length > 0) {
      toast(`Opened ${file.name}, but it does not contain the models for ${[...new Set(missing)].map((n) => `"${n}"`).join(', ')}. They show as plain blocks; import the original STL or 3MF again to restore them.`, 'error');
    } else toast(`Opened ${file.name}`);
  } catch (e) {
    console.error(`Could not open ${file.name}`, e);
    toast(`Could not open ${file.name}: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
});
$('btn-new').addEventListener('click', async () => {
  if (await confirmDialog('Start a new project? The current one is replaced (Undo brings it back).', 'New project')) update(starterProject());
});
