// Dimension lines drawn over the bin preview, like the measurements on a drawing.
import * as THREE from 'three';
import { BIN_CLEARANCE, FLOOR_TOP, GRID_PITCH, LIP_HEIGHT, SOCKET_CHAMFER_BOTTOM, SOCKET_CHAMFER_TOP, UNIT_HEIGHT } from '../core/constants';
import { interiorSize } from '../core/layout';
import type { BinSpec } from '../core/types';

/** How far a dimension line stands off the bin, in mm. */
const GAP = 8;
const OUTSIDE = '#3a424d';
const INSIDE = '#1d5fd0';

/** A label that stays the same size on screen however far the camera is. */
function label(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const font = '600 40px system-ui, sans-serif';
  const measure = canvas.getContext('2d');
  if (!measure) throw new Error('This browser cannot draw text for the dimension labels');
  measure.font = font;
  canvas.width = Math.ceil(measure.measureText(text).width) + 24;
  canvas.height = 56;
  // Resizing a canvas resets its drawing state, so the font is set again.
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, 12);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Drawn on top of the bin: a measurement hidden behind a wall is no use.
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false, transparent: true }));
  const height = 0.03;
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
  sprite.renderOrder = 11;
  return sprite;
}

type Point = [number, number, number];

/**
 * The measurements of a design as a group to add to the preview scene: grey
 * for the outside, blue for the usable inside. The bin is centred on the
 * origin and stands on z = 0, as the preview draws it.
 */
export function buildDimensions(bin: BinSpec): THREE.Group {
  const group = new THREE.Group();
  const segments: Record<string, number[]> = { [OUTSIDE]: [], [INSIDE]: [] };
  const mm = (v: number) => v.toFixed(1);

  // One measurement from a to b on the bin. The line is drawn moved out by
  // `out` so it clears the bin, with a short witness line back to each end.
  const measure = (a: Point, b: Point, out: Point, text: string, color: string) => {
    const at = (p: Point, k: number): Point => [p[0] + out[0] * k, p[1] + out[1] * k, p[2] + out[2] * k];
    segments[color]!.push(...at(a, 1), ...at(b, 1), ...a, ...at(a, 1.2), ...b, ...at(b, 1.2));
    const sprite = label(text, color);
    const [p, q] = [at(a, 1), at(b, 1)];
    sprite.position.set((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
    group.add(sprite);
  };

  // An imported model is measured as the file really is; its grid size is only how it is planned.
  const [ow, od, oh] = bin.imported?.sizeMm ?? [
    bin.widthUnits * GRID_PITCH - BIN_CLEARANCE,
    bin.depthUnits * GRID_PITCH - BIN_CLEARANCE,
    bin.heightUnits * UNIT_HEIGHT + (bin.stackingLip ? LIP_HEIGHT : 0),
  ];
  const [x, y] = [ow / 2, od / 2];
  measure([-x, -y, 0], [x, -y, 0], [0, -GAP, 0], mm(ow), OUTSIDE);
  measure([x, -y, 0], [x, y, 0], [GAP, 0, 0], mm(od), OUTSIDE);
  measure([x, y, 0], [x, y, oh], [GAP, 0, 0], mm(oh), OUTSIDE);

  if (!bin.imported) {
    const inside = interiorSize(bin);
    // Compartments are measured right on the inside faces of the back and
    // left walls, so each line visibly starts and ends on the wall or divider
    // face it measures. Lines floating above the rim looked misplaced: the
    // lip overhangs the wall there and hides where the inside really starts.
    const bodyTop = bin.heightUnits * UNIT_HEIGHT;
    // Under a lip the wall leans inward for its last stretch; stay below that.
    const lean = bin.stackingLip ? Math.max(0, SOCKET_CHAMFER_BOTTOM + SOCKET_CHAMFER_TOP - BIN_CLEARANCE / 2 - bin.wallThickness) : 0;
    const dividerTop = FLOOR_TOP + bin.dividerHeightRatio * (bodyTop - FLOOR_TOP);
    // A scallop dips the divider's top; its lowest point is in the middle.
    const dividerLow = dividerTop - (bin.dividerScallop?.middleDepthRatio ?? 0) * (dividerTop - FLOOR_TOP);
    const z = Math.min(dividerLow, bodyTop - lean);
    const tick = Math.min(2.5, (z - FLOOR_TOP) / 2);
    const span = (a: Point, b: Point, text: string) => {
      segments[INSIDE]!.push(...a, ...b, a[0], a[1], a[2] - tick, a[0], a[1], a[2] + tick, b[0], b[1], b[2] - tick, b[0], b[1], b[2] + tick);
      const sprite = label(text, INSIDE);
      sprite.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2]);
      group.add(sprite);
    };
    const [ix, iy] = [inside.width / 2, inside.depth / 2];
    // Rounded corners fill the angle where a divider meets the wall, so there
    // the lines run through the middle of the compartments, where the spans are true.
    const curved = bin.compartmentCorners !== undefined && (bin.compartmentCorners.wallRadiusRatio > 0 || bin.compartmentCorners.centreRadiusRatio > 0);
    const [backRow, firstColumn] = [inside.rows[inside.rows.length - 1]!, inside.columns[0]!];
    const lineY = curved ? -iy + (backRow[0] + backRow[1]) / 2 : iy;
    const lineX = curved ? -ix + (firstColumn[0] + firstColumn[1]) / 2 : -ix;
    for (const [start, end] of inside.columns) span([-ix + start, lineY, z], [-ix + end, lineY, z], mm(end - start));
    for (const [start, end] of inside.rows) span([lineX, -iy + start, z], [lineX, -iy + end, z], mm(end - start));
    measure([-x, -y, FLOOR_TOP], [-x, -y, FLOOR_TOP + inside.heightToTop], [0, -GAP, 0], `${mm(inside.heightToTop)} inside`, INSIDE);
    if (inside.heightIfStacked !== undefined) {
      measure([-x, -y, FLOOR_TOP], [-x, -y, FLOOR_TOP + inside.heightIfStacked], [0, -GAP * 2.4, 0], `${mm(inside.heightIfStacked)} stacked`, INSIDE);
    }
  }

  for (const [color, points] of Object.entries(segments)) {
    if (points.length === 0) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
    lines.renderOrder = 10;
    group.add(lines);
  }
  return group;
}

/** Frees the textures and buffers of a group made by buildDimensions. */
export function disposeDimensions(group: THREE.Group): void {
  group.traverse((o) => {
    const item = o as THREE.Sprite | THREE.LineSegments;
    if (item instanceof THREE.Sprite) {
      item.material.map?.dispose();
      item.material.dispose();
    } else if (item instanceof THREE.LineSegments) {
      item.geometry.dispose();
      (item.material as THREE.Material).dispose();
    }
  });
}
