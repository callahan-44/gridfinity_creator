import { GRID_PITCH, LIP_HEIGHT, UNIT_HEIGHT } from '../core/constants';
import { dropAt, footprint, maxStackUnits, placementsAbove, printList, spaceGrid, topHeightMm, validate } from '../core/layout';
import type { Footprint, Issue } from '../core/layout';
import type { Align, BinSpec, Placement, Project } from '../core/types';
import { sizeLabel } from './designer';
import { baseplatePieces, baseplatePrintList, MIN_BED_MM, pieceLabel, pieceSizeMm } from '../core/baseplate';
import { SOCKET_HEIGHT } from '../core/geometry';
import { clear, h, numberField, s, setChecked, setValue } from './dom';
import { exportBaseplatePiece, exportBin } from './exporter';
import { toast } from './feedback';
import { edit, getProject, subscribe } from './store';
import { importButton } from './importer';
import { createSpace3D } from './space3d';

type ViewMode = '2d' | '3d' | 'both';

const overlaps = (a: Footprint, b: Footprint) => a.col < b.col + b.cols && b.col < a.col + a.cols && a.row < b.row + b.rows && b.row < a.row + a.rows;

function textColorFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#111' : '#fff';
}

export function createPlanner(root: HTMLElement): { setActive(active: boolean): void } {
  // ---- UI state (not part of the saved project) ----
  let active = false;
  let dirty = true;
  let selectedPid: string | null = null;
  let armedBinId: string | null = null;
  let movingPid: string | null = null;
  /** Orientation of the armed or carried bin. */
  let ghostRotated = false;
  let hover: { col: number; row: number } | null = null;
  let mode: ViewMode = 'both';
  /** Index into the sorted distinct z levels; null shows every layer. */
  let layerIdx: number | null = null;

  const bin = (p: Project, id: string) => p.bins.find((b) => b.id === id);

  // ---- space settings ----
  const setSpace = (key: string, fn: (s: Project['space']) => void) => edit((p) => fn(p.space), `space:${key}`);
  const spName = h('input', { type: 'text', onInput: () => setSpace('name', (sp) => (sp.name = spName.value)) });
  const spW = numberField('Width (X)', { min: 42, max: 5000, step: 1, unit: 'mm' }, (v) => setSpace('w', (sp) => (sp.widthMm = v)));
  const spD = numberField('Depth (Y)', { min: 42, max: 5000, step: 1, unit: 'mm' }, (v) => setSpace('d', (sp) => (sp.depthMm = v)));
  const spH = numberField('Height (Z)', { min: 10, max: 2000, step: 1, unit: 'mm' }, (v) => setSpace('h', (sp) => (sp.heightMm = v)));
  const spSeat = numberField('Seat height', { min: 0, max: 100, step: 0.1, unit: 'mm' }, (v) => setSpace('seat', (sp) => (sp.seatHeightMm = v)));
  // The stored value says where the grid sits; the labels say where the
  // leftover ends up, which is what one sees in the drawer. A grid at the
  // start of an axis leaves all the leftover at its far end.
  const alignSelect = (label: string, key: 'alignX' | 'alignY', atEnd: string, atStart: string) => {
    const names: Record<Align, string> = { center: 'Split evenly', start: `All ${atEnd}`, end: `All ${atStart}` };
    const sel = h('select', { onChange: () => setSpace(key, (sp) => (sp[key] = sel.value as Align)) },
      ...(['center', 'start', 'end'] as const).map((v) => h('option', { value: v }, names[v])));
    return { sel, el: h('label', { class: 'field' }, h('span', {}, label), sel) };
  };
  const alX = alignSelect('Leftover width', 'alignX', 'on the right', 'on the left');
  const alY = alignSelect('Leftover depth', 'alignY', 'at the back', 'at the front');
  const derived = h('p', { class: 'facts' });
  const spacePanel = h('section', { class: 'panel' },
    h('h2', {}, 'Space'),
    h('label', { class: 'field wide' }, h('span', {}, 'Name'), spName),
    h('div', { class: 'grid2' }, spW.el, spD.el, spH.el, spSeat.el, alX.el, alY.el),
    derived);

  // ---- palette ----
  const palette = h('div', { class: 'palette' });
  let paletteSig = '';
  const importBtn = importButton((ids) => {
    // Arm the first imported design so it can be placed straight away.
    if (ids[0]) {
      armedBinId = ids[0];
      movingPid = null;
      ghostRotated = false;
    }
    refresh();
  });
  // The R key has always turned the bin being placed; the button makes that
  // findable and shows which way round the bin will land.
  const turnBtn = h('button', { onClick: () => { if (carried(getProject())) { ghostRotated = !ghostRotated; refresh(); } } }, 'Rotate');
  const turnText = h('span', { class: 'hint-text' });
  function renderTurn(p: Project) {
    const c = carried(p);
    turnBtn.disabled = !c;
    turnBtn.title = c ? 'Turn the bin a quarter turn before dropping it (R)' : 'Pick a design or move a bin first';
    if (c) {
      const f = footprint(c.bin, { col: 0, row: 0, rotated: ghostRotated });
      turnText.textContent = `${c.bin.name || 'Bin'}: ${f.cols} wide x ${f.rows} deep${ghostRotated ? ', rotated' : ''}`;
    } else turnText.textContent = 'Pick a design to rotate it before placing.';
  }
  const palettePanel = h('section', { class: 'panel' }, h('h2', {}, 'Place a bin'),
    // Above the list: with many designs a button under it would scroll out of sight.
    h('div', { class: 'row' }, turnBtn, turnText), palette, importBtn,
    h('p', { class: 'hint-text' }, 'Pick a design, then click the grid or the 3D view. Rotate or R turns it, Esc stops.'));

  // ---- details ----
  const details = h('div', {});
  const detailsPanel = h('section', { class: 'panel' }, h('h2', {}, 'Selected bin'), details);

  // ---- issues / print list ----
  const issuesList = h('ul', { class: 'issues' });
  const issuesPanel = h('section', { class: 'panel' }, h('h2', {}, 'Issues'), issuesList);
  const printBody = h('div', {});
  const printPanel = h('section', { class: 'panel' }, h('h2', {}, 'Print list'), printBody);

  // ---- baseplate ----
  // Typing a bed size merges into one undo step; each tick of the box is its own.
  const bpBed = numberField('Print bed', { min: MIN_BED_MM, max: 2000, step: 1, unit: 'mm' }, (v) => edit((p) => (p.baseplate.bedMm = v), 'baseplate:bed'));
  const bpFill = h('input', { type: 'checkbox', onChange: () => edit((p) => (p.baseplate.fillLeftover = bpFill.checked)) });
  const bpFacts = h('p', { class: 'facts' });
  const bpBody = h('div', {});
  const platePanel = h('section', { class: 'panel' }, h('h2', {}, 'Baseplate'),
    h('div', { class: 'grid2' }, bpBed.el,
      h('label', { class: 'field', title: 'Adds solid margin where the space is wider or deeper than the grid, on the sides chosen under Space.' }, h('span', {}, 'Fill leftover space'), bpFill)),
    bpFacts, bpBody);

  // ---- views ----
  const svgHost = h('div', { class: 'svg-host' });
  const hint = h('div', { class: 'hint-bar' });
  const layerInput = h('input', { type: 'range', min: 0, max: 0, step: 1, onInput: () => { layerIdx = Number(layerInput.value) >= levels().length ? null : Number(layerInput.value); refresh(); } });
  const layerLabel = h('span', {});
  const layerBox = h('label', { class: 'layer' }, h('span', {}, 'Layer'), layerInput, layerLabel);
  const view2d = h('div', { class: 'view2d' }, svgHost, h('div', { class: 'row between' }, hint, layerBox));
  const host3d = h('div', { class: 'view3d' });
  const view3dWrap = h('div', { class: 'view3d-wrap' }, host3d);
  const space3d = createSpace3D(host3d, {
    onHover(cell) {
      hover = cell;
      renderGhost();
    },
    onClick(cell, placementId) {
      dropOrSelect(cell, placementId);
    },
  });

  const modeButtons = (['2d', '3d', 'both'] as const).map((m) =>
    h('button', { class: 'seg', onClick: () => { mode = m; applyMode(); } }, m === '2d' ? '2D' : m === '3d' ? '3D' : 'Both'));
  const center = h('section', { class: 'center' }, h('div', { class: 'row' }, h('div', { class: 'segs' }, ...modeButtons)), view2d, view3dWrap);
  function applyMode() {
    view2d.hidden = mode === '3d';
    view3dWrap.hidden = mode === '2d';
    center.dataset.mode = mode;
    modeButtons.forEach((b, i) => b.classList.toggle('on', (['2d', '3d', 'both'] as const)[i] === mode));
    requestAnimationFrame(() => space3d.resize());
  }

  root.append(
    h('div', { class: 'col-left' }, spacePanel, palettePanel, detailsPanel),
    center,
    h('div', { class: 'col-right' }, issuesPanel, printPanel, platePanel));

  // ---- helpers ----
  const levels = (): number[] => [...new Set(getProject().placements.map((p) => p.zUnits))].sort((a, b) => a - b);
  const visiblePlacements = (p: Project): Placement[] => {
    const lv = levels();
    if (layerIdx === null) return p.placements;
    const limit = lv[layerIdx] ?? Infinity;
    return p.placements.filter((pl) => pl.zUnits <= limit);
  };

  function sanitizeState(p: Project) {
    if (selectedPid && !p.placements.some((x) => x.id === selectedPid)) selectedPid = null;
    if (movingPid && !p.placements.some((x) => x.id === movingPid)) movingPid = null;
    if (armedBinId && !bin(p, armedBinId)) armedBinId = null;
    const lv = levels();
    if (layerIdx !== null && layerIdx >= lv.length) layerIdx = null;
  }

  /** Bin that the pointer is currently placing: an armed design or the one being carried. */
  function carried(p: Project): { bin: BinSpec; ignore?: string } | null {
    if (movingPid) {
      const pl = p.placements.find((x) => x.id === movingPid);
      const b = pl && bin(p, pl.binId);
      return b ? { bin: b, ignore: movingPid } : null;
    }
    if (armedBinId) {
      const b = bin(p, armedBinId);
      return b ? { bin: b } : null;
    }
    return null;
  }

  /** Footprint placed so the hovered cell is its middle; feels steadier than anchoring the min corner. */
  function anchored(b: BinSpec, cell: { col: number; row: number }) {
    const f = footprint(b, { col: 0, row: 0, rotated: ghostRotated });
    return { col: cell.col - Math.floor((f.cols - 1) / 2), row: cell.row - Math.floor((f.rows - 1) / 2), rotated: ghostRotated };
  }

  function stackDepth(p: Project, pl: Placement, memo: Map<string, number>): number {
    const known = memo.get(pl.id);
    if (known !== undefined) return known;
    const b = bin(p, pl.binId);
    if (!b) return 1;
    const fp = footprint(b, pl);
    let d = 1;
    for (const o of p.placements) {
      const ob = bin(p, o.binId);
      if (!ob || o === pl || o.zUnits + ob.heightUnits !== pl.zUnits) continue;
      if (overlaps(footprint(ob, o), fp)) d = Math.max(d, 1 + stackDepth(p, o, memo));
    }
    memo.set(pl.id, d);
    return d;
  }

  // ---- 2D view ----
  let svg: SVGSVGElement | null = null;
  let ghostLayer: SVGGElement | null = null;
  let geom = { W: 0, D: 0, offsetX: 0, offsetY: 0 };

  const rectFor = (f: Footprint, inset = 0) => ({
    x: geom.offsetX + f.col * GRID_PITCH + inset,
    y: geom.D - (geom.offsetY + (f.row + f.rows) * GRID_PITCH) + inset,
    width: f.cols * GRID_PITCH - 2 * inset,
    height: f.rows * GRID_PITCH - 2 * inset,
  });

  function render2D(p: Project, issues: Issue[]) {
    const { space } = p;
    const g = spaceGrid(space);
    geom = { W: space.widthMm, D: space.depthMm, offsetX: g.offsetX, offsetY: g.offsetY };
    const issueIds = new Set(issues.map((i) => i.placementId));
    const el = s('svg', { viewBox: `-6 -16 ${geom.W + 12} ${geom.D + 32}`, class: 'plan', preserveAspectRatio: 'xMidYMid meet' });
    el.append(
      s('defs', {}, s('pattern', { id: 'hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('rect', { width: 6, height: 6, fill: '#e4e7ea' }), s('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: '#b5bcc4', 'stroke-width': 1.5 }))),
      s('rect', { x: 0, y: 0, width: geom.W, height: geom.D, fill: 'url(#hatch)', stroke: '#2b3640', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' }),
    );
    if (g.cols > 0 && g.rows > 0) {
      const gx = g.offsetX, gy = geom.D - g.offsetY - g.rows * GRID_PITCH;
      el.append(s('rect', { x: gx, y: gy, width: g.cols * GRID_PITCH, height: g.rows * GRID_PITCH, fill: '#fbfcfd' }));
      let d = '';
      for (let c = 0; c <= g.cols; c++) d += `M${gx + c * GRID_PITCH} ${gy}v${g.rows * GRID_PITCH}`;
      for (let r = 0; r <= g.rows; r++) d += `M${gx} ${gy + r * GRID_PITCH}h${g.cols * GRID_PITCH}`;
      el.append(s('path', { d, stroke: '#c6ced6', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', fill: 'none' }));
    }
    el.append(
      s('text', { x: geom.W / 2, y: -4, 'text-anchor': 'middle', class: 'axis-label' }, 'Back'),
      s('text', { x: geom.W / 2, y: geom.D + 11, 'text-anchor': 'middle', class: 'axis-label' }, 'Front'));

    const memo = new Map<string, number>();
    const shown = [...visiblePlacements(p)].sort((a, b) => a.zUnits - b.zUnits);
    for (const pl of shown) {
      const b = bin(p, pl.binId);
      if (!b) continue;
      const fp = footprint(b, pl);
      const r = rectFor(fp, 0.25);
      const selected = pl.id === selectedPid;
      const group = s('g', { 'data-pid': pl.id, opacity: pl.id === movingPid ? 0.3 : undefined, class: 'placed' });
      group.append(s('rect', { ...r, rx: 3.75, fill: b.color, stroke: selected ? '#ffb000' : issueIds.has(pl.id) ? '#d11a2a' : 'rgba(0,0,0,0.4)',
        'stroke-width': selected || issueIds.has(pl.id) ? 3 : 1, 'vector-effect': 'non-scaling-stroke' }));
      if (selected && issueIds.has(pl.id)) group.append(s('rect', { ...rectFor(fp, 2.5), rx: 2, fill: 'none', stroke: '#d11a2a', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
      else if (issueIds.has(pl.id) && !selected) group.append(s('rect', { ...rectFor(fp, 2), rx: 2, fill: 'none', stroke: '#d11a2a', 'stroke-width': 1.5, 'stroke-dasharray': '4 3', 'vector-effect': 'non-scaling-stroke' }));
      const fs = Math.min(7, Math.max(3.5, Math.min(r.width, r.height) / 6));
      const maxChars = Math.max(2, Math.floor(r.width / (fs * 0.58)));
      const label = b.name.length > maxChars ? `${b.name.slice(0, maxChars - 1)}…` : b.name;
      const fill = textColorFor(b.color);
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      group.append(
        s('text', { x: cx, y: cy - fs * 0.1, 'text-anchor': 'middle', 'font-size': fs, fill, class: 'bin-label' }, label),
        s('text', { x: cx, y: cy + fs * 1.1, 'text-anchor': 'middle', 'font-size': fs * 0.9, fill, class: 'bin-label' }, `${b.heightUnits}U`));
      if (pl.zUnits > 0) {
        const txt = `×${stackDepth(p, pl, memo)} · ${pl.zUnits + b.heightUnits}U`;
        const bw = txt.length * 4.1 + 4;
        group.append(
          s('rect', { x: r.x + r.width - bw - 1.5, y: r.y + 1.5, width: bw, height: 8, rx: 3, fill: '#1c2630', opacity: 0.88 }),
          s('text', { x: r.x + r.width - bw / 2 - 1.5, y: r.y + 7.4, 'text-anchor': 'middle', 'font-size': 5.2, fill: '#fff' }, txt));
      }
      el.append(group);
    }
    // Where the baseplate is cut into printable pieces, margins included.
    // Drawn over the bins, which would otherwise hide the seams of a full layout.
    for (const piece of baseplatePieces(space, p.baseplate)) {
      const size = pieceSizeMm(piece);
      const x = g.offsetX + piece.col * GRID_PITCH - piece.padLeft;
      const yFront = g.offsetY + piece.row * GRID_PITCH - piece.padFront;
      el.append(s('rect', { x, y: geom.D - yFront - size.depth, width: size.width, height: size.depth, fill: 'none', stroke: '#5b6b7a',
        'stroke-width': 1.5, 'stroke-dasharray': '6 4', 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }));
    }
    ghostLayer = s('g', { 'pointer-events': 'none' });
    el.append(ghostLayer);

    el.addEventListener('mousemove', (e) => {
      hover = cellAt(e);
      renderGhost();
    });
    el.addEventListener('mouseleave', () => {
      hover = null;
      renderGhost();
    });
    el.addEventListener('click', onSvgClick);
    svg = el;
    svgHost.replaceChildren(el);
    renderGhost();
  }

  function cellAt(e: MouseEvent): { col: number; row: number } | null {
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const col = Math.floor((pt.x - geom.offsetX) / GRID_PITCH);
    const row = Math.floor((geom.D - pt.y - geom.offsetY) / GRID_PITCH);
    return { col, row };
  }

  function renderGhost() {
    if (!ghostLayer) return;
    clear(ghostLayer);
    const p = getProject();
    const c = carried(p);
    if (!c || !hover) space3d.setGhost(null);
    if (!c) {
      hint.textContent = selectedPid ? 'R rotates the selected bin; Delete removes it.' : 'Click a bin to select it, or pick a design to place.';
      hint.classList.remove('bad');
      return;
    }
    const verb = movingPid ? `Moving "${c.bin.name}"` : `Placing "${c.bin.name}"`;
    if (!hover) {
      hint.textContent = `${verb}. Hover the grid; click to drop, R rotates, Esc cancels.`;
      hint.classList.remove('bad');
      return;
    }
    const at = anchored(c.bin, hover);
    const d = dropAt(p, c.bin, at, c.ignore);
    const ok = d.problem === null;
    const fp = footprint(c.bin, at);
    space3d.setGhost({ project: p, bin: c.bin, at, zUnits: d.zUnits, ok });
    ghostLayer.append(s('rect', { ...rectFor(fp, 0.25), rx: 3.75, fill: ok ? '#2fa44f' : '#d11a2a', 'fill-opacity': 0.45, stroke: ok ? '#1d7a37' : '#a30f1c', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    hint.textContent = ok ? `${verb} at column ${at.col + 1}, row ${at.row + 1}, level ${d.zUnits}U. Click to drop.` : `${verb}: ${d.problem}`;
    hint.classList.toggle('bad', !ok);
  }

  function onSvgClick(e: MouseEvent) {
    const hit = (e.target as Element).closest('[data-pid]');
    dropOrSelect(cellAt(e), hit?.getAttribute('data-pid') ?? null);
  }

  /** A click in either view: drops the carried bin on the cell, or selects the placement under the pointer. */
  function dropOrSelect(cell: { col: number; row: number } | null, placementId: string | null) {
    const p = getProject();
    const c = carried(p);
    // In 3D the pointer can be over empty sky, where there is no cell; while
    // carrying a bin such a click does nothing instead of dropping the selection.
    if (c && !cell) return;
    if (c && cell) {
      const at = anchored(c.bin, cell);
      const d = dropAt(p, c.bin, at, c.ignore);
      if (d.problem) {
        toast(`Cannot drop here: ${d.problem}`, 'error');
        return;
      }
      // The bin may land above the level the layer slider is limited to, where
      // it would not be drawn and the drop would look like it did nothing.
      layerIdx = null;
      if (movingPid) {
        const id = movingPid;
        edit((draft) => {
          const pl = draft.placements.find((x) => x.id === id);
          if (pl) Object.assign(pl, { col: at.col, row: at.row, rotated: at.rotated, zUnits: d.zUnits });
        });
        movingPid = null;
        selectedPid = id;
      } else {
        const id = crypto.randomUUID();
        const binId = c.bin.id;
        edit((draft) => draft.placements.push({ id, binId, col: at.col, row: at.row, rotated: at.rotated, zUnits: d.zUnits }));
      }
      refresh();
      return;
    }
    selectedPid = placementId;
    refresh();
  }

  // ---- panels ----
  function renderPalette(p: Project) {
    const sig = JSON.stringify([armedBinId, p.bins.map((b) => [b.id, b.name, b.color, sizeLabel(b)])]);
    if (sig === paletteSig) return;
    paletteSig = sig;
    clear(palette);
    if (p.bins.length === 0) palette.append(h('p', { class: 'empty' }, 'Create bin designs in the Bin designer tab first.'));
    for (const b of p.bins) {
      palette.append(h('button', { class: `bin-item${b.id === armedBinId ? ' selected' : ''}`, onClick: () => {
        armedBinId = armedBinId === b.id ? null : b.id;
        movingPid = null;
        ghostRotated = false;
        refresh();
      } }, h('span', { class: 'swatch', style: `background:${b.color}` }), h('span', { class: 'bin-name' }, b.name || '(unnamed)'), h('span', { class: 'bin-size' }, sizeLabel(b))));
    }
  }

  function rotateSelected(p: Project) {
    const pl = p.placements.find((x) => x.id === selectedPid);
    const b = pl && bin(p, pl.binId);
    if (!pl || !b) return;
    const d = dropAt(p, b, { col: pl.col, row: pl.row, rotated: !pl.rotated }, pl.id);
    if (d.problem || d.zUnits !== pl.zUnits || placementsAbove(p, pl.id).length > 0) {
      toast(`Cannot rotate: ${d.problem ?? (placementsAbove(p, pl.id).length > 0 ? 'bins rest on it.' : 'it would land at a different height.')}`, 'error');
      return;
    }
    edit((draft) => {
      const x = draft.placements.find((q) => q.id === pl.id);
      if (x) x.rotated = !x.rotated;
    });
  }

  function deleteSelected(p: Project) {
    const pl = p.placements.find((x) => x.id === selectedPid);
    if (!pl) return;
    const above = placementsAbove(p, pl.id);
    const ids = new Set([pl.id, ...above.map((a) => a.id)]);
    edit((draft) => (draft.placements = draft.placements.filter((x) => !ids.has(x.id))));
    toast(above.length === 0 ? 'Removed 1 bin.' : `Removed ${ids.size} bins: the selected one and ${above.length} resting on it.`);
    selectedPid = null;
    refresh();
  }

  function renderDetails(p: Project, issues: Issue[]) {
    clear(details);
    const pl = p.placements.find((x) => x.id === selectedPid);
    if (!pl) {
      details.append(h('p', { class: 'empty' }, 'Click a placed bin to see and edit it.'));
      return;
    }
    const b = bin(p, pl.binId);
    const above = placementsAbove(p, pl.id);
    const mine = issues.filter((i) => i.placementId === pl.id);
    if (!b) {
      details.append(h('p', { class: 'bad-text' }, 'Its bin design no longer exists.'), h('button', { onClick: () => deleteSelected(p) }, 'Delete'));
      return;
    }
    const fp = footprint(b, pl);
    const rot = dropAt(p, b, { col: pl.col, row: pl.row, rotated: !pl.rotated }, pl.id);
    const canRotate = !rot.problem && rot.zUnits === pl.zUnits && above.length === 0;
    details.append(
      h('dl', { class: 'kv' },
        h('dt', {}, 'Design'), h('dd', {}, `${b.name} (${sizeLabel(b)})`),
        h('dt', {}, 'Position'), h('dd', {}, `column ${pl.col + 1}, row ${pl.row + 1}, covers ${fp.cols} x ${fp.rows}${pl.rotated ? ', rotated' : ''}`),
        h('dt', {}, 'Level'), h('dd', {}, `${pl.zUnits}U above the baseplate`),
        h('dt', {}, 'Top'), h('dd', {}, `${topHeightMm(p.space, b, pl.zUnits).toFixed(1)} mm from the floor`),
        above.length > 0 ? h('dt', {}, 'On top') : null, above.length > 0 ? h('dd', {}, `${above.length} bin${above.length === 1 ? '' : 's'}`) : null),
      ...mine.map((i) => h('p', { class: 'bad-text' }, i.message)),
      h('div', { class: 'row' },
        h('button', { disabled: !canRotate, title: canRotate ? 'Rotate 90 degrees (R)' : rot.problem ?? 'Cannot rotate here', onClick: () => rotateSelected(getProject()) }, 'Rotate'),
        h('button', { disabled: above.length > 0, title: above.length > 0 ? 'Remove the bins on top first' : 'Pick up, then click to drop', onClick: () => {
          movingPid = pl.id;
          armedBinId = null;
          ghostRotated = pl.rotated;
          refresh();
        } }, movingPid === pl.id ? 'Moving...' : 'Move'),
        h('button', { class: 'danger', onClick: () => deleteSelected(getProject()) }, 'Delete')));
  }

  function renderIssues(p: Project, issues: Issue[]) {
    clear(issuesList);
    if (issues.length === 0) {
      issuesList.append(h('li', { class: 'ok' }, p.placements.length === 0 ? 'Nothing placed yet.' : 'No problems found.'));
      return;
    }
    for (const i of issues) {
      issuesList.append(h('li', {}, h('button', { class: 'issue', onClick: () => {
        selectedPid = i.placementId;
        const z = p.placements.find((x) => x.id === i.placementId)?.zUnits ?? 0;
        const lv = levels();
        if (layerIdx !== null && z > (lv[layerIdx] ?? Infinity)) layerIdx = null; // make sure the bin is visible
        refresh();
      } }, h('span', { class: 'kind' }, i.kind), ' ', i.message)));
    }
  }

  function renderPrint(p: Project) {
    clear(printBody);
    const list = printList(p);
    if (list.length === 0) {
      printBody.append(h('p', { class: 'empty' }, 'Place bins to build the list.'));
      return;
    }
    const total = list.reduce((n, e) => n + e.count, 0);
    printBody.append(
      h('table', { class: 'print' },
        ...list.map((e) => h('tr', {},
          h('td', {}, h('span', { class: 'swatch', style: `background:${e.bin.color}` }), ' ', e.bin.name),
          h('td', {}, sizeLabel(e.bin)),
          h('td', { class: 'num' }, `×${e.count}`),
          h('td', {}, h('button', { onClick: () => void exportBin(e.bin, '3mf') }, 'Export 3MF'))))),
      h('p', { class: 'facts' }, `${total} bin${total === 1 ? '' : 's'} in total`));
  }

  function renderPlate(p: Project) {
    bpBed.set(p.baseplate.bedMm);
    setChecked(bpFill, p.baseplate.fillLeftover);
    clear(bpBody);
    const floor = p.space.seatHeightMm;
    const pieces = baseplatePieces(p.space, p.baseplate);
    if (pieces.length === 0) {
      bpFacts.textContent = 'The space is smaller than one 42 mm cell, so there is no baseplate.';
      return;
    }
    const g = spaceGrid(p.space);
    const pads = pieces.reduce((m, x) => ({ l: Math.max(m.l, x.padLeft), r: Math.max(m.r, x.padRight), f: Math.max(m.f, x.padFront), b: Math.max(m.b, x.padBack) }), { l: 0, r: 0, f: 0, b: 0 });
    const margin = [[pads.l, 'left'], [pads.r, 'right'], [pads.f, 'front'], [pads.b, 'back']].filter(([mm]) => (mm as number) > 0).map(([mm, side]) => `${mm} mm ${side}`).join(', ');
    bpFacts.textContent = `${g.cols} x ${g.rows} cells in ${pieces.length} piece${pieces.length === 1 ? '' : 's'} (dashed in the 2D view). `
      + `Margin: ${margin || 'none'}. `
      + (floor > 0 ? `${(floor + SOCKET_HEIGHT).toFixed(2)} mm thick: a ${floor} mm floor, the seat height, under the sockets.` : `${SOCKET_HEIGHT} mm thick open frame, since the seat height is 0.`);
    bpBody.append(h('table', { class: 'print' },
      ...baseplatePrintList(pieces).map((e) => {
        const size = pieceSizeMm(e.piece);
        return h('tr', {},
          h('td', {}, pieceLabel(e.piece)),
          h('td', {}, `${size.width} x ${size.depth} mm`),
          h('td', { class: 'num' }, `×${e.count}`),
          h('td', {},
            h('button', { onClick: () => void exportBaseplatePiece(e.piece, floor, '3mf') }, '3MF'), ' ',
            h('button', { onClick: () => void exportBaseplatePiece(e.piece, floor, 'stl') }, 'STL')));
      })));
  }

  function renderSpace(p: Project) {
    const sp = p.space;
    setValue(spName, sp.name);
    spW.set(sp.widthMm); spD.set(sp.depthMm); spH.set(sp.heightMm); spSeat.set(sp.seatHeightMm);
    setValue(alX.sel, sp.alignX); setValue(alY.sel, sp.alignY);
    const g = spaceGrid(sp);
    derived.textContent = `Grid ${g.cols} x ${g.rows} cells. Leftover ${g.slackX.toFixed(1)} mm in X, ${g.slackY.toFixed(1)} mm in Y. Tallest stack: ${maxStackUnits(sp, true)}U with a lipped top, ${maxStackUnits(sp, false)}U with a plain top (lip adds ${LIP_HEIGHT} mm, 1U = ${UNIT_HEIGHT} mm).`;
  }

  function renderLayer(p: Project) {
    const lv = levels();
    layerBox.hidden = lv.length < 2;
    layerInput.max = String(lv.length);
    layerInput.value = String(layerIdx ?? lv.length);
    layerLabel.textContent = layerIdx === null ? 'All' : `up to ${lv[layerIdx] ?? 0}U`;
    void p;
  }

  function refresh() {
    if (!active) {
      dirty = true;
      return;
    }
    dirty = false;
    const p = getProject();
    sanitizeState(p);
    const issues = validate(p);
    renderSpace(p);
    renderPalette(p);
    renderTurn(p);
    renderLayer(p);
    render2D(p, issues);
    renderDetails(p, issues);
    renderIssues(p, issues);
    renderPrint(p);
    renderPlate(p);
    void space3d.update(p, selectedPid, movingPid);
  }

  subscribe(() => refresh());

  document.addEventListener('keydown', (e) => {
    if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select') || document.querySelector('.overlay')) return;
    const p = getProject();
    if (e.key === 'Escape') {
      if (movingPid || armedBinId) { movingPid = null; armedBinId = null; }
      else selectedPid = null;
      refresh();
    } else if (e.key === 'r' || e.key === 'R') {
      if (carried(p)) { ghostRotated = !ghostRotated; refresh(); }
      else rotateSelected(p);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedPid && !carried(p)) {
      e.preventDefault();
      deleteSelected(p);
    }
  });

  applyMode();
  return { setActive(a) { active = a; if (a && dirty) refresh(); if (a) space3d.resize(); } };
}
