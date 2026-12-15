import * as THREE from 'three';
import { buildBinMesh } from '../core/geometry';
import { newBin } from '../core/defaults';
import { roundHolePreset } from '../core/presets';
import { interiorSize, placementsLostWithBin } from '../core/layout';
import { BIN_CLEARANCE, GRID_PITCH, LIP_HEIGHT, MAX_DIVIDER_THICKNESS, MAX_SCALLOP_DEPTH_RATIO, MAX_WALL_THICKNESS, MIN_DIVIDER_THICKNESS, MIN_HEIGHT_UNITS, MIN_WALL_THICKNESS, UNIT_HEIGHT } from '../core/constants';
import type { BinSpec } from '../core/types';
import { clear, h, numberField, setChecked, setValue, sliderField, type NumberField } from './dom';
import { exportBin } from './exporter';
import { importButton } from './importer';
import { confirmDialog, toast } from './feedback';
import { buildDimensions, disposeDimensions } from './dimensions';
import { geometryKey } from './meshcache';
import { edit, getProject, subscribe } from './store';
import { binMaterial, createView3D, toGeometry } from './view3d';

const SWATCHES = ['#4f9d69', '#3f7fbf', '#c9803a', '#9b5fc0', '#c0504d', '#3aa5a5', '#8a8f2e', '#6b7a8f'];

const equalSplit = (n: number): number[] => Array.from({ length: n - 1 }, (_, i) => (i + 1) / n);
export const sizeLabel = (b: BinSpec): string => `${b.widthUnits}x${b.depthUnits}x${b.heightUnits}U`;

export function createDesigner(root: HTMLElement): { setActive(active: boolean): void } {
  let selectedId: string | null = null;
  let renderedListSig = '';
  let lastGeomKey = '';
  let lastFramedId: string | null = null;
  let buildToken = 0;
  let buildTimer = 0;
  let mesh: THREE.Mesh | null = null;

  const current = (): BinSpec | undefined => getProject().bins.find((b) => b.id === selectedId);
  /** Typing in one field merges into one undo step; pass coalesce = false for a one-off choice such as a tick box. */
  const change = (key: string, fn: (b: BinSpec) => void, coalesce = true) => {
    const id = selectedId;
    edit((p) => {
      const b = p.bins.find((x) => x.id === id);
      if (b) fn(b);
    }, coalesce ? `bin:${id}:${key}` : undefined);
  };

  // ---- list ----
  const list = h('ul', { class: 'bin-list' });
  const addBtn = h('button', { onClick: addBin }, 'New');
  const dupBtn = h('button', { onClick: duplicateBin }, 'Duplicate');
  const delBtn = h('button', { onClick: () => void deleteBin() }, 'Delete');

  function addBin() {
    const id = crypto.randomUUID();
    const n = getProject().bins.length;
    edit((p) => p.bins.push(newBin(id, { name: `Bin ${n + 1}`, color: SWATCHES[n % SWATCHES.length] })));
    selectedId = id;
    refresh();
  }
  function duplicateBin() {
    const src = current();
    if (!src) return;
    const id = crypto.randomUUID();
    edit((p) => p.bins.push({ ...structuredClone(src), id, name: `${src.name} copy` }));
    selectedId = id;
    refresh();
  }
  async function deleteBin() {
    const b = current();
    if (!b) return;
    const placed = getProject().placements.filter((p) => p.binId === b.id).length;
    const doomed = placementsLostWithBin(getProject(), b.id);
    if (placed > 0) {
      const stacked = doomed.size - placed;
      const extra = stacked > 0 ? ` and the ${stacked} bin${stacked === 1 ? '' : 's'} stacked on top` : '';
      const ok = await confirmDialog(`"${b.name}" is placed ${placed} time${placed === 1 ? '' : 's'} in the space. Deleting it removes those placements${extra} too.`, 'Delete bin and placements');
      if (!ok) return;
    }
    const idx = getProject().bins.findIndex((x) => x.id === b.id);
    edit((p) => {
      p.bins = p.bins.filter((x) => x.id !== b.id);
      p.placements = p.placements.filter((pl) => !doomed.has(pl.id));
    });
    const bins = getProject().bins;
    selectedId = bins[Math.min(idx, bins.length - 1)]?.id ?? null;
    refresh();
  }

  // ---- form ----
  const name = h('input', { type: 'text', maxLength: 60, onInput: () => change('name', (b) => (b.name = name.value)) });
  const width = numberField('Width', { min: 1, max: 12, step: 1, integer: true, unit: 'cells' }, (v) => change('w', (b) => (b.widthUnits = v)));
  const depth = numberField('Depth', { min: 1, max: 12, step: 1, integer: true, unit: 'cells' }, (v) => change('d', (b) => (b.depthUnits = v)));
  const height = numberField('Height', { min: 1, max: 22, step: 1, integer: true, unit: 'U',
    // An imported model can be a 1U tray; a generated bin needs 2U for its floor.
    check: (v) => v >= (current()?.imported ? 1 : MIN_HEIGHT_UNITS) }, (v) => change('h', (b) => (b.heightUnits = v)));
  const lip = h('input', { type: 'checkbox', onChange: () => change('lip', (b) => (b.stackingLip = lip.checked)) });
  const wall = numberField('Wall thickness', { min: MIN_WALL_THICKNESS, max: MAX_WALL_THICKNESS, step: 0.1, unit: 'mm' }, (v) => change('wall', (b) => (b.wallThickness = v)));
  const color = h('input', { type: 'color', onInput: () => change('color', (b) => (b.color = color.value)) });
  const cols = numberField('Columns', { min: 1, max: 20, step: 1, integer: true }, (v) => change('cols', (b) => (b.dividersX = equalSplit(v))));
  const rows = numberField('Rows', { min: 1, max: 20, step: 1, integer: true }, (v) => change('rows', (b) => (b.dividersY = equalSplit(v))));
  const divX = h('div', { class: 'dividers' });
  const divY = h('div', { class: 'dividers' });
  const divH = sliderField('Divider height', { min: 10, max: 100, step: 1, unit: '% of interior' }, (v) => change('divh', (b) => (b.dividerHeightRatio = v / 100)));
  // Both depths are % of the divider's height. The middle is never shallower than the
  // walls. A value that would break that is flagged and ignored, like the divider
  // positions: rewriting the other field on every keystroke would wreck it while
  // typing (the 5 on the way to 50 would drag the other field down to 5).
  const scallopMax = MAX_SCALLOP_DEPTH_RATIO * 100;
  const EPS = 1e-6;
  const scallopOn = h('input', { type: 'checkbox', onChange: () => change('scallop', (b) => {
    if (scallopOn.checked) b.dividerScallop = { startDepthRatio: 0.1, middleDepthRatio: 0.4 };
    else delete b.dividerScallop;
  }, false) });
  const scallopStart = sliderField('Depth at the walls',
    { min: 0, max: scallopMax, step: 1, unit: '% of divider', clamp: (v) => Math.min(v, (current()?.dividerScallop?.middleDepthRatio ?? 1) * 100), check: (v) => v <= (current()?.dividerScallop?.middleDepthRatio ?? 1) * 100 + EPS },
    (v) => change('scallopStart', (b) => { if (b.dividerScallop) b.dividerScallop.startDepthRatio = v / 100; }));
  const scallopMiddle = sliderField('Depth in the middle',
    { min: 0, max: scallopMax, step: 1, unit: '% of divider', clamp: (v) => Math.max(v, (current()?.dividerScallop?.startDepthRatio ?? 0) * 100), check: (v) => v >= (current()?.dividerScallop?.startDepthRatio ?? 0) * 100 - EPS },
    (v) => change('scallopMiddle', (b) => { if (b.dividerScallop) b.dividerScallop.middleDepthRatio = v / 100; }));
  const scallopFields = h('div', {},
    scallopStart.el, scallopMiddle.el,
    h('p', { class: 'hint-text' }, 'Each divider top dips along a smooth curve, deepest in the middle where a hand reaches in, and curves up into the walls. The middle cannot be shallower than the walls: if a box turns red, change the other depth first.'));
  const scallopBlock = h('div', {}, h('label', { class: 'check' }, scallopOn, ' Scoop the divider tops (scallop)'), scallopFields);

  // ---- divider width and rounded compartments ----
  // Widening the dividers for the first time also rounds the compartments, since a
  // thick divider with square holes is rarely what is wanted (a tube needs a round hole).
  // Once the width has been set, un-ticking the rounding sticks.
  const dividerWidth = sliderField('Divider width', { min: MIN_DIVIDER_THICKNESS, max: MAX_DIVIDER_THICKNESS, step: 0.1, unit: 'mm' }, (v) => change('dividerWidth', (b) => {
    if (b.dividerThickness === undefined && !b.compartmentCorners && v > b.wallThickness) b.compartmentCorners = { wallRadiusRatio: 1, centreRadiusRatio: 1 };
    b.dividerThickness = v;
  }));
  const matchWalls = h('button', { title: 'Make the dividers as thick as the walls, and keep them that way', onClick: () => change('dividerWidth', (b) => { delete b.dividerThickness; }, false) }, 'Match walls');
  const cornersOn = h('input', { type: 'checkbox', onChange: () => change('corners', (b) => {
    if (cornersOn.checked) b.compartmentCorners = { wallRadiusRatio: 1, centreRadiusRatio: 1 };
    else delete b.compartmentCorners;
  }, false) });
  const curveWalls = sliderField('Curve at the outer walls', { min: 0, max: 100, step: 1, unit: '%' }, (v) => change('curveWalls', (b) => {
    if (b.compartmentCorners) b.compartmentCorners.wallRadiusRatio = v / 100;
  }));
  const curveCentre = sliderField('Curve where dividers cross', { min: 0, max: 100, step: 1, unit: '%' }, (v) => change('curveCentre', (b) => {
    if (b.compartmentCorners) b.compartmentCorners.centreRadiusRatio = v / 100;
  }));
  const curveFields = h('div', {}, curveWalls.el, curveCentre.el,
    h('p', { class: 'hint-text' }, '100% rounds a corner into a half-circle, so equal curves on square compartments make round holes. Different curves make oval or egg-shaped holes; with unequal dividers each compartment is rounded to its own size.'));
  const shapeBlock = h('div', {},
    h('h3', {}, 'Divider shape'),
    dividerWidth.el,
    h('div', { class: 'row' }, matchWalls, h('span', { class: 'hint-text' }, 'Thicker dividers use more plastic.')),
    h('label', { class: 'check' }, cornersOn, ' Curve the compartment corners'),
    curveFields);

  // One click for the common case: round holes for tubes (lipstick, pens, brushes).
  let tubeMm = 21;
  let clearanceMm = 0.5;
  const tube = numberField('Tube diameter', { min: 3, max: 80, step: 0.5, unit: 'mm' }, (v) => { tubeMm = v; });
  const clearance = numberField('Clearance', { min: 0, max: 5, step: 0.1, unit: 'mm' }, (v) => { clearanceMm = v; });
  tube.set(tubeMm);
  clearance.set(clearanceMm);
  const applyHoles = h('button', { title: 'Sets the dividers, their width and the curves so each hole is the tube plus the clearance', onClick: () => {
    const b = current();
    if (!b) return;
    const made = roundHolePreset(b, tubeMm, clearanceMm);
    if ('error' in made) {
      toast(made.error, 'error');
      return;
    }
    change('holes', (x) => {
      x.dividersX = made.dividersX;
      x.dividersY = made.dividersY;
      x.dividerThickness = made.dividerThickness;
      x.compartmentCorners = made.compartmentCorners;
    }, false);
    toast(`Made ${made.dividersX.length + 1} x ${made.dividersY.length + 1} holes of ${made.holeWidth.toFixed(1)} x ${made.holeDepth.toFixed(1)} mm.`);
  } }, 'Make round holes');
  const holesBlock = h('div', {},
    h('div', { class: 'sub' }, 'Round holes for tubes'),
    h('div', { class: 'grid2' }, tube.el, clearance.el),
    h('div', { class: 'row' }, applyHoles, h('span', { class: 'hint-text' }, 'Replaces the dividers and curves.')));

  const facts = h('p', { class: 'facts' });

  // A number field restores its remembered value when focus leaves, so the
  // fields must be kept and updated through set(); writing input.value
  // directly would leave them remembering nothing and blanking on blur.
  const dividerFields = new Map<HTMLElement, NumberField[]>();
  function syncDividers(host: HTMLElement, values: number[], key: 'dividersX' | 'dividersY') {
    let fields = dividerFields.get(host) ?? [];
    if (fields.length !== values.length) {
      clear(host);
      fields = [];
      dividerFields.set(host, fields);
      values.forEach((_, i) => {
        const f = numberField(`${i + 1}`, { min: 0.1, max: 99.9, step: 0.1, unit: '%',
          check: (v) => {
            const list = current()?.[key] ?? [];
            return v > (list[i - 1] ?? 0) * 100 && v < (list[i + 1] ?? 1) * 100;
          } }, (v) => change(`${key}${i}`, (b) => (b[key][i] = v / 100)));
        fields.push(f);
        host.append(f.el);
      });
    }
    values.forEach((v, i) => fields[i]?.set(v * 100));
    host.classList.toggle('none', values.length === 0);
  }

  // Everything that only applies to bins this app generates; hidden for imported models.
  const compartments = h('div', {},
    h('h3', {}, 'Compartments'),
    h('div', { class: 'grid2' }, cols.el, rows.el),
    h('div', { class: 'sub' }, 'Column dividers, % across the width'), divX,
    h('div', { class: 'sub' }, 'Row dividers, % along the depth'), divY,
    holesBlock, divH.el, shapeBlock, scallopBlock);

  const exportRow = h('div', { class: 'row' },
    h('button', { class: 'primary', onClick: () => { const b = current(); if (b) void exportBin(b, '3mf'); } }, 'Export 3MF'),
    h('button', { onClick: () => { const b = current(); if (b) void exportBin(b, 'stl'); } }, 'Export STL'));

  const form = h('div', { class: 'form' },
    h('label', { class: 'field wide' }, h('span', {}, 'Name'), name),
    h('div', { class: 'grid2' }, width.el, depth.el, height.el, wall.el),
    h('div', { class: 'row' }, h('label', { class: 'check' }, lip, ' Stacking lip'), h('label', { class: 'check' }, 'Colour ', color)),
    compartments,
    facts,
    exportRow,
  );
  const empty = h('p', { class: 'empty' }, 'No bin designs yet. Press New to add one.');

  const side = h('section', { class: 'panel designer-side' },
    h('h2', {}, 'Bin designs'),
    h('div', { class: 'row' }, addBtn, dupBtn, delBtn, importButton((ids) => { selectedId = ids[0] ?? selectedId; lastGeomKey = ''; refresh(); })),
    list, empty, form);

  // ---- preview ----
  const previewHost = h('div', { class: 'view3d' });
  const status = h('div', { class: 'view-status' });
  const showDims = h('input', { type: 'checkbox', checked: true, onChange: () => { if (dims) dims.visible = showDims.checked; view?.requestRender(); } });
  const previewWrap = h('section', { class: 'preview' }, previewHost, status,
    h('label', { class: 'check view-option' }, showDims, ' Dimensions (mm): grey outside, blue inside'),
    h('div', { class: 'hint' }, 'Drag to orbit, wheel to zoom, right-drag to pan'));
  root.append(side, previewWrap);

  const view = createView3D(previewHost);
  const material = binMaterial('#4f9d69');
  if (view) {
    const grid = new THREE.GridHelper(GRID_PITCH * 12, 12, 0xb8bfc7, 0xd5dade);
    grid.rotateX(Math.PI / 2);
    grid.position.z = -0.05;
    view.scene.add(grid);
  }

  // The measurements come from the design's numbers, not from the mesh, so
  // they are redrawn at once while the mesh itself is still being built.
  let dims: THREE.Group | null = null;
  function showDimensions(spec: BinSpec | undefined) {
    if (!view) return;
    if (dims) {
      view.scene.remove(dims);
      disposeDimensions(dims);
      dims = null;
    }
    if (spec) {
      dims = buildDimensions(spec);
      dims.visible = showDims.checked;
      view.scene.add(dims);
    }
    view.requestRender();
  }

  // At most one rebuild every 150 ms, always of the latest design. Waiting for
  // the edits to stop would show nothing until a slider drag ended.
  function schedulePreview() {
    if (buildTimer) return;
    buildTimer = window.setTimeout(() => {
      buildTimer = 0;
      void rebuildPreview();
    }, 150);
  }

  async function rebuildPreview() {
    const spec = current();
    if (!view || !spec) return;
    const token = ++buildToken;
    status.textContent = 'Building...';
    status.classList.remove('error');
    try {
      const data = await buildBinMesh(structuredClone(spec));
      if (token !== buildToken) return; // a newer edit superseded this build
      const geometry = toGeometry(data);
      if (mesh) {
        view.scene.remove(mesh);
        mesh.geometry.dispose();
      }
      mesh = new THREE.Mesh(geometry, material);
      view.scene.add(mesh);
      if (lastFramedId !== spec.id && geometry.boundingBox) {
        lastFramedId = spec.id;
        // Room around the bin for the dimension lines and their labels.
        view.frame(geometry.boundingBox.clone().expandByScalar(14));
      }
      status.textContent = '';
      view.requestRender();
    } catch (e) {
      if (token !== buildToken) return;
      console.error('Preview build failed', e);
      status.textContent = `Could not build preview: ${e instanceof Error ? e.message : String(e)}`;
      status.classList.add('error');
    }
  }

  // ---- sync ----
  function refresh() {
    const p = getProject();
    if (!p.bins.some((b) => b.id === selectedId)) selectedId = p.bins[0]?.id ?? null;
    const b = current();

    const counts = new Map<string, number>();
    for (const pl of p.placements) counts.set(pl.binId, (counts.get(pl.binId) ?? 0) + 1);
    const sig = JSON.stringify([selectedId, p.bins.map((x) => [x.id, x.name, sizeLabel(x), x.color, counts.get(x.id) ?? 0])]);
    if (sig !== renderedListSig) {
      renderedListSig = sig;
      clear(list);
      for (const x of p.bins) {
        list.append(h('li', {},
          h('button', { class: `bin-item${x.id === selectedId ? ' selected' : ''}`, onClick: () => { selectedId = x.id; refresh(); } },
            h('span', { class: 'swatch', style: `background:${x.color}` }),
            h('span', { class: 'bin-name' }, x.name || '(unnamed)'),
            h('span', { class: 'bin-size' }, sizeLabel(x)),
            h('span', { class: 'bin-count', title: 'Placed in the space' }, `${counts.get(x.id) ?? 0} placed`))));
      }
    }

    form.hidden = !b;
    empty.hidden = !!b;
    dupBtn.disabled = delBtn.disabled = !b;
    if (!b) {
      buildToken++;
      if (mesh && view) { view.scene.remove(mesh); mesh.geometry.dispose(); mesh = null; view.requestRender(); }
      showDimensions(undefined);
      status.textContent = '';
      lastGeomKey = '';
      return;
    }

    setValue(name, b.name);
    width.set(b.widthUnits);
    depth.set(b.depthUnits);
    height.set(b.heightUnits);
    setChecked(lip, b.stackingLip);
    wall.set(b.wallThickness);
    setValue(color, b.color);
    cols.set(b.dividersX.length + 1);
    rows.set(b.dividersY.length + 1);
    syncDividers(divX, b.dividersX, 'dividersX');
    syncDividers(divY, b.dividersY, 'dividersY');
    divH.set(b.dividerHeightRatio * 100);
    const hasDividers = b.dividersX.length + b.dividersY.length > 0;
    dividerWidth.set(b.dividerThickness ?? b.wallThickness);
    matchWalls.disabled = b.dividerThickness === undefined;
    setChecked(cornersOn, !!b.compartmentCorners);
    curveFields.hidden = !b.compartmentCorners;
    if (b.compartmentCorners) {
      curveWalls.set(b.compartmentCorners.wallRadiusRatio * 100);
      curveCentre.set(b.compartmentCorners.centreRadiusRatio * 100);
    }
    // Corners where dividers cross only exist when there are dividers both ways.
    const crossing = b.dividersX.length > 0 && b.dividersY.length > 0;
    curveCentre.input.disabled = curveCentre.slider.disabled = !crossing;
    curveCentre.el.title = crossing ? '' : 'Needs dividers in both directions';
    shapeBlock.hidden = !hasDividers;
    setChecked(scallopOn, !!b.dividerScallop);
    scallopFields.hidden = !b.dividerScallop;
    scallopBlock.hidden = b.dividersX.length + b.dividersY.length === 0;
    if (b.dividerScallop) {
      scallopStart.set(b.dividerScallop.startDepthRatio * 100);
      scallopMiddle.set(b.dividerScallop.middleDepthRatio * 100);
    }
    const ow = b.widthUnits * GRID_PITCH - BIN_CLEARANCE;
    const od = b.depthUnits * GRID_PITCH - BIN_CLEARANCE;
    const oh = b.heightUnits * UNIT_HEIGHT + (b.stackingLip ? LIP_HEIGHT : 0);
    compartments.hidden = wall.el.hidden = !!b.imported;
    height.input.min = String(b.imported ? 1 : MIN_HEIGHT_UNITS);
    if (b.imported) {
      const [sx, sy, sz] = b.imported.sizeMm;
      facts.textContent = `Imported from ${b.imported.fileName}: ${sx.toFixed(1)} x ${sy.toFixed(1)} x ${sz.toFixed(1)} mm. `
        + `Width, depth, height and lip tell the planner how to treat it (planned as ${ow.toFixed(1)} x ${od.toFixed(1)} mm, ${oh.toFixed(1)} mm tall); they do not change the model.`;
    } else {
      const inside = interiorSize(b);
      const mm = (v: number) => v.toFixed(1);
      const lines = [
        `Outside: ${mm(ow)} x ${mm(od)} mm, ${mm(oh)} mm tall${b.stackingLip ? ' including the lip' : ''}.`,
        `Inside: ${mm(inside.width)} mm long x ${mm(inside.depth)} mm wide.`,
        `Inside height to the top: ${mm(inside.heightToTop)} mm.`,
        inside.heightIfStacked === undefined
          ? 'No lip, so nothing can be stacked on this bin.'
          : `Max height of contents with a bin stacked on top: ${mm(inside.heightIfStacked)} mm.`,
      ];
      // Only worth a line when the lip really is narrower than the walls below it.
      if (inside.openingWidth < inside.width - 0.05) {
        lines.splice(2, 0, `Opening under the lip: ${mm(inside.openingWidth)} x ${mm(inside.openingDepth)} mm.`);
      }
      // Equal compartments read better as a count and one size than as a list of the same number.
      const spans = (list: [number, number][]) => {
        const sizes = list.map(([start, end]) => mm(end - start));
        return sizes.every((s) => s === sizes[0]) ? `${sizes.length} x ${sizes[0]} mm` : `${sizes.join(', ')} mm`;
      };
      if (b.dividersX.length + b.dividersY.length > 0) {
        const sizes = new Set(inside.holes.map((x) => `${mm(x.width)} x ${mm(x.depth)}`));
        const tubeMax = Math.min(...inside.holes.map((x) => x.fitsTube));
        lines.push(`${inside.holes.length} compartments${sizes.size === 1 ? `, each ${[...sizes][0]} mm` : ''}; the smallest takes a tube up to ${mm(tubeMax)} mm.`);
        if (inside.holes.some((x) => Math.min(x.width, x.depth) < 5)) lines.push('Some compartments are under 5 mm wide: dividers that close together merge.');
      }
      if (b.dividersX.length > 0) lines.push(`Compartments along the length: ${spans(inside.columns)}.`);
      if (b.dividersY.length > 0) lines.push(`Compartments along the width: ${spans(inside.rows)}.`);
      facts.replaceChildren(...lines.map((line) => h('div', {}, line)));
    }
    material.color.set(b.color);

    const key = `${b.id}|${geometryKey(b)}`;
    if (key !== lastGeomKey) {
      lastGeomKey = key;
      showDimensions(b);
      schedulePreview();
    } else view?.requestRender();
  }

  subscribe(refresh);
  refresh();
  return { setActive: (a) => { if (a) view?.resize(); } };
}
