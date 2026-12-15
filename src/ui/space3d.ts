import * as THREE from 'three';
import { GRID_PITCH, UNIT_HEIGHT } from '../core/constants';
import { cellAtPoint, footprint, spaceGrid } from '../core/layout';
import type { BinSpec, Placement, Project } from '../core/types';
import { cachedGeometry, geometryKey, pruneGeometry } from './meshcache';
import { binMaterial, createView3D } from './view3d';

export interface Cell {
  col: number;
  row: number;
}

/** Where the bin being placed would land, shown as a translucent bin. */
export interface Ghost3D {
  /** The project the landing spot was worked out for; its grid and seat height position the ghost. */
  project: Project;
  bin: BinSpec;
  at: Pick<Placement, 'col' | 'row' | 'rotated'>;
  zUnits: number;
  ok: boolean;
}

export interface Space3DEvents {
  /** The grid cell under the pointer, or null when the pointer is off the space. */
  onHover(cell: Cell | null): void;
  /** A click that was not an orbit drag: the cell under the pointer and the placed bin hit, if any. */
  onClick(cell: Cell | null, placementId: string | null): void;
}

/** Directions from the space toward the camera for the preset buttons. */
const PRESETS: { label: string; title: string; dir: THREE.Vector3 }[] = [
  { label: 'Iso', title: 'From the front-right, above', dir: new THREE.Vector3(0.45, -1, 0.8) },
  // Straight down is tilted a hair toward the front: with Z as "up" the orbit
  // controls cannot hold a view exactly along Z.
  { label: 'Top', title: 'From above, front at the bottom', dir: new THREE.Vector3(0, -0.002, 1) },
  { label: 'Front', title: 'From the front', dir: new THREE.Vector3(0, -1, 0.12) },
  { label: 'Side', title: 'From the right side', dir: new THREE.Vector3(1, 0, 0.12) },
];

/** A pointer that travels further than this between press and release was orbiting, not clicking. */
const CLICK_SLOP_PX = 5;

/** 3D view of the whole space. World origin is the space's min corner (left, front, floor); +Y is toward the back. */
export function createSpace3D(host: HTMLElement, events: Space3DEvents) {
  const view = createView3D(host);
  const status = document.createElement('div');
  status.className = 'view-status';
  host.append(status);

  const shell = new THREE.Group();
  const bins = new THREE.Group();
  const ghostMaterial = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.55, depthWrite: false, flatShading: true, side: THREE.DoubleSide });
  const ghostMesh = new THREE.Mesh(new THREE.BufferGeometry(), ghostMaterial);
  ghostMesh.visible = false;
  view?.scene.add(shell, bins, ghostMesh);
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  let sizeKey = '';
  let shellKey = '';
  let token = 0;
  let ghostToken = 0;
  /** Blocks standing in for designs whose model could not be built; owned here, unlike cached bin geometry. */
  let oldStandIns: THREE.BufferGeometry[] = [];
  /** Designs whose build failure is already in the console, so it is not logged on every refresh. */
  const failedOnce = new Set<string>();
  let current: Project | null = null;

  const spaceBox = (p: Project) => new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(p.space.widthMm, p.space.depthMm, p.space.heightMm));

  if (view) {
    const presets = document.createElement('div');
    presets.className = 'view-presets segs';
    for (const preset of PRESETS) {
      const b = document.createElement('button');
      b.className = 'seg';
      b.textContent = preset.label;
      b.title = preset.title;
      b.addEventListener('click', () => { if (current) view.frame(spaceBox(current), preset.dir); });
      presets.append(b);
    }
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Drag to orbit, wheel to zoom, right-drag to pan. Click to select or place.';
    host.append(presets, hint);
  }

  const material = (color: string, look: 'plain' | 'selected' | 'moving') => {
    const key = `${color}|${look}`;
    let m = materials.get(key);
    if (!m) {
      m = binMaterial(color,
        look === 'selected' ? { emissive: 0xffb000, emissiveIntensity: 0.55 }
        : look === 'moving' ? { transparent: true, opacity: 0.25, depthWrite: false }
        : {});
      materials.set(key, m);
    }
    return m;
  };

  function rebuildShell(project: Project) {
    const { space } = project;
    for (const child of [...shell.children]) {
      shell.remove(child);
      const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      mesh.geometry?.dispose();
      mesh.material?.dispose();
    }
    const box = new THREE.BoxGeometry(space.widthMm, space.depthMm, space.heightMm).translate(space.widthMm / 2, space.depthMm / 2, space.heightMm / 2);
    const walls = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0x6aa0d8, transparent: true, opacity: 0.07, depthWrite: false }));
    shell.add(walls, new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0x4a6a8a })));
    const g = spaceGrid(space);
    if (g.cols > 0 && g.rows > 0) {
      // The baseplate: seat height is how thick it is, so bins stand on top of it.
      const t = Math.max(space.seatHeightMm, 0.4);
      const w = g.cols * GRID_PITCH;
      const d = g.rows * GRID_PITCH;
      const slab = new THREE.BoxGeometry(w, d, t).translate(g.offsetX + w / 2, g.offsetY + d / 2, t / 2);
      shell.add(new THREE.Mesh(slab, new THREE.MeshStandardMaterial({ color: 0x8d97a3, roughness: 0.9 })));
      // Cell lines on the baseplate, so a bin can be aimed at a cell in 3D.
      const pts: number[] = [];
      const z = t + 0.05;
      for (let c = 0; c <= g.cols; c++) pts.push(g.offsetX + c * GRID_PITCH, g.offsetY, z, g.offsetX + c * GRID_PITCH, g.offsetY + d, z);
      for (let r = 0; r <= g.rows; r++) pts.push(g.offsetX, g.offsetY + r * GRID_PITCH, z, g.offsetX + w, g.offsetY + r * GRID_PITCH, z);
      const lines = new THREE.BufferGeometry();
      lines.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      shell.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0xc9d0d8 })));
    }
  }

  function place(mesh: THREE.Object3D, project: Project, bin: BinSpec, at: Pick<Placement, 'col' | 'row' | 'rotated'>, zUnits: number) {
    const grid = spaceGrid(project.space);
    const fp = footprint(bin, at);
    mesh.position.set(
      grid.offsetX + (fp.col + fp.cols / 2) * GRID_PITCH,
      grid.offsetY + (fp.row + fp.rows / 2) * GRID_PITCH,
      project.space.seatHeightMm + zUnits * UNIT_HEIGHT,
    );
    mesh.rotation.z = at.rotated ? Math.PI / 2 : 0;
  }

  async function update(project: Project, selectedPlacementId: string | null, movingPlacementId: string | null) {
    if (!view) return;
    current = project;
    const { space } = project;
    // The name is not part of the picture, so typing it must not rebuild anything.
    const key = JSON.stringify([space.widthMm, space.depthMm, space.heightMm, space.seatHeightMm, space.alignX, space.alignY]);
    if (key !== shellKey) {
      shellKey = key;
      rebuildShell(project);
    }
    // Only a change of the space's size moves the camera; other edits keep the user's view.
    const size = JSON.stringify([space.widthMm, space.depthMm, space.heightMm]);
    if (size !== sizeKey) {
      sizeKey = size;
      view.frame(spaceBox(project));
    }
    const my = ++token;
    const byId = new Map<string, BinSpec>(project.bins.map((b) => [b.id, b]));
    const used = [...new Set(project.placements.map((p) => p.binId))].map((id) => byId.get(id)).filter((b): b is BinSpec => !!b);
    try {
      const geoms = new Map<string, THREE.BufferGeometry>();
      const unavailable: string[] = [];
      const standIns: THREE.BufferGeometry[] = [];
      await Promise.all(used.map(async (b) => {
        try {
          geoms.set(b.id, await cachedGeometry(b));
        } catch (e) {
          // Usually an imported model whose triangles are not in this browser.
          // A plain block of the planned size stands in for it, so the rest
          // of the layout still shows and the bin can still be picked.
          if (!failedOnce.has(b.id)) console.error(`Could not build the 3D model of "${b.name}"`, e);
          failedOnce.add(b.id);
          unavailable.push(b.name);
          const w = b.widthUnits * GRID_PITCH - 0.5, d = b.depthUnits * GRID_PITCH - 0.5, hgt = b.heightUnits * UNIT_HEIGHT;
          const block = new THREE.BoxGeometry(w, d, hgt).translate(0, 0, hgt / 2);
          standIns.push(block);
          geoms.set(b.id, block);
        }
      }));
      if (my !== token) {
        standIns.forEach((g) => g.dispose());
        return; // a newer update is on its way
      }
      bins.clear(); // bin geometry and materials are shared and cached, so they are not disposed here
      oldStandIns.forEach((g) => g.dispose());
      oldStandIns = standIns;
      for (const pl of project.placements) {
        const bin = byId.get(pl.binId);
        const geom = bin && geoms.get(bin.id);
        if (!bin || !geom) continue;
        const moving = pl.id === movingPlacementId;
        const mesh = new THREE.Mesh(geom, material(bin.color, moving ? 'moving' : pl.id === selectedPlacementId ? 'selected' : 'plain'));
        mesh.userData.placementId = pl.id;
        // The bin being moved is treated as already lifted out: see-through,
        // and invisible to the pointer so the cells behind and under it can be aimed at.
        if (moving) mesh.raycast = () => {};
        place(mesh, project, bin, pl, pl.zUnits);
        bins.add(mesh);
      }
      pruneGeometry(new Set(project.bins.map(geometryKey)));
      status.textContent = unavailable.length > 0
        ? `Shown as plain blocks because the model is not available: ${unavailable.join(', ')}. Import the original file again to restore it.`
        : '';
      status.classList.toggle('error', unavailable.length > 0);
      view.requestRender();
    } catch (e) {
      if (my !== token) return;
      console.error('3D space build failed', e);
      status.textContent = `Could not build bin meshes: ${e instanceof Error ? e.message : String(e)}`;
      status.classList.add('error');
    }
  }

  function setGhost(ghost: Ghost3D | null) {
    if (!view) return;
    const my = ++ghostToken;
    const hide = () => {
      if (!ghostMesh.visible) return;
      ghostMesh.visible = false;
      view.requestRender();
    };
    if (!ghost) {
      hide();
      return;
    }
    const { project } = ghost;
    cachedGeometry(ghost.bin).then(
      (geom) => {
        if (my !== ghostToken) return; // the pointer has moved on
        ghostMesh.geometry = geom; // shared with the cache, which owns disposal
        ghostMaterial.color.set(ghost.ok ? 0x2fa44f : 0xd11a2a);
        place(ghostMesh, project, ghost.bin, ghost.at, ghost.zUnits);
        ghostMesh.visible = true;
        view.requestRender();
      },
      () => {
        // update() reports a design whose model cannot be built; the ghost just stays hidden.
        if (my === ghostToken) hide(); // do not leave an old ghost pointing at the wrong cell
      },
    );
  }

  // ---- pointer: which cell and which placed bin are under it ----
  const raycaster = new THREE.Raycaster();

  function pick(e: PointerEvent): { cell: Cell | null; placementId: string | null } {
    if (!view || !current) return { cell: null, placementId: null };
    const rect = view.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, view.camera);
    const grid = spaceGrid(current.space);
    const hit = raycaster.intersectObjects(bins.children, false)[0];
    if (hit) {
      // Step just inside the bin: a hit on a side wall lies exactly on the
      // boundary between two cells and could round into the neighbour.
      const inside = hit.point.clone().addScaledVector(raycaster.ray.direction, 0.5);
      return { cell: cellAtPoint(grid, inside.x, inside.y), placementId: (hit.object.userData.placementId as string | undefined) ?? null };
    }
    const floor = new THREE.Plane(new THREE.Vector3(0, 0, 1), -current.space.seatHeightMm);
    const point = raycaster.ray.intersectPlane(floor, new THREE.Vector3());
    return { cell: point ? cellAtPoint(grid, point.x, point.y) : null, placementId: null };
  }

  if (view) {
    const canvas = view.renderer.domElement;
    // A press counts as a click only if the pointer never strayed, so an
    // orbit drag that happens to end where it began does not also drop a bin.
    let down: { x: number; y: number; strayed: boolean } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY, strayed: false } : null;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP_PX) down.strayed = true;
      // While a button is held the pointer is orbiting; the ghost stays where it was.
      if (e.buttons === 0) events.onHover(pick(e).cell);
    });
    canvas.addEventListener('pointerleave', () => events.onHover(null));
    canvas.addEventListener('pointerup', (e) => {
      const press = down;
      down = null;
      const picked = pick(e);
      if (press && !press.strayed) events.onClick(picked.cell, picked.placementId);
      // After an orbit the camera has moved, so a different cell is under the pointer.
      else events.onHover(picked.cell);
    });
    // Zooming also changes what is under a still pointer.
    canvas.addEventListener('wheel', () => events.onHover(null), { passive: true });
  }

  return { update, setGhost, resize: () => view?.resize(), requestRender: () => view?.requestRender() };
}
