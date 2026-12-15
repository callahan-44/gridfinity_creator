import { strFromU8, unzipSync } from 'fflate';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { FLOOR_TOP, GRID_PITCH, UNIT_HEIGHT } from '../constants';
import { newBin } from '../defaults';
import { interiorSize } from '../layout';
import type { BinSpec, MeshData } from '../types';
import { buildBinManifold } from './bin';
import { buildBinMesh, exportBin3mf, exportBinStl } from './index';
import { getKernel } from './kernel';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await getKernel();
});

function spec(overrides: Partial<BinSpec>): BinSpec {
  return newBin('test', { name: 'Test bin', ...overrides });
}

/** Builds the bin as a Manifold, runs fn, and frees everything fn registered. */
function withSolids<T>(fn: (make: (s: BinSpec) => Manifold, keep: (m: Manifold) => Manifold) => T): T {
  const owned: Manifold[] = [];
  const keep = (m: Manifold) => {
    owned.push(m);
    return m;
  };
  try {
    return fn((s) => keep(buildBinManifold(wasm, s)), keep);
  } finally {
    for (const m of owned) m.delete();
  }
}

function bbox(mesh: MeshData) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = mesh.positions[i + a]!;
      min[a] = Math.min(min[a]!, v);
      max[a] = Math.max(max[a]!, v);
    }
  }
  return { min, max, size: max.map((v, a) => v - min[a]!) };
}

function signedVolume(mesh: MeshData): number {
  const p = mesh.positions;
  let v = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]! * 3, b = mesh.indices[t + 1]! * 3, c = mesh.indices[t + 2]! * 3;
    v +=
      p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) -
      p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) +
      p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return v / 6;
}

/** Every directed edge appears exactly once and its reverse exactly once. */
function edgeProblems(mesh: MeshData): number {
  const directed = new Map<string, number>();
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const key = `${idx[t + e]},${idx[t + ((e + 1) % 3)]}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
  }
  let problems = 0;
  for (const [key, count] of directed) {
    const [a, b] = key.split(',');
    if (count !== 1 || directed.get(`${b},${a}`) !== 1) problems++;
  }
  return problems;
}

function inside(m: Manifold, z: number, x: number, y: number): boolean {
  const cs = m.slice(z);
  try {
    return cs.windingNumber([[x, y]])[0] === 1;
  } finally {
    cs.delete();
  }
}

function sliceWidth(m: Manifold, z: number): number {
  const cs = m.slice(z);
  try {
    const b = cs.bounds();
    return b.max[0] - b.min[0];
  } finally {
    cs.delete();
  }
}

describe('bounding box and placement', () => {
  it('is 83.5 x 83.5 x 35 for a 2x2x5U bin without a lip, centred, on z = 0', async () => {
    const b = bbox(await buildBinMesh(spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false })));
    expect(b.size[0]).toBeCloseTo(83.5, 3);
    expect(b.size[1]).toBeCloseTo(83.5, 3);
    expect(b.size[2]).toBeCloseTo(35, 3);
    expect(b.min[0]).toBeCloseTo(-41.75, 3);
    expect(b.min[1]).toBeCloseTo(-41.75, 3);
    expect(b.min[2]).toBe(0);
  });

  it('adds 4.4 mm for the stacking lip', async () => {
    const b = bbox(await buildBinMesh(spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: true })));
    expect(b.size[2]).toBeCloseTo(39.4, 3);
    expect(b.size[0]).toBeCloseTo(83.5, 3);
  });

  it('handles non-square footprints (1x3x3U with lip)', async () => {
    const b = bbox(await buildBinMesh(spec({ widthUnits: 1, depthUnits: 3, heightUnits: 3, stackingLip: true })));
    expect(b.size[0]).toBeCloseTo(41.5, 3);
    expect(b.size[1]).toBeCloseTo(125.5, 3);
    expect(b.size[2]).toBeCloseTo(25.4, 3);
  });
});

describe('mesh validity', () => {
  const cases: Array<[string, Partial<BinSpec>]> = [
    ['1x1x2U plain', { widthUnits: 1, depthUnits: 1, heightUnits: 2, stackingLip: false }],
    ['2x2x5U lip', { widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: true }],
    ['3x1x3U lip, thin walls, dividers', { widthUnits: 3, depthUnits: 1, heightUnits: 3, wallThickness: 0.8, dividersX: [0.33, 0.66], dividersY: [0.5] }],
    ['2x3x6U lip, thickest walls', { widthUnits: 2, depthUnits: 3, heightUnits: 6, wallThickness: 2.6, dividersX: [0.02, 0.98] }],
  ];
  for (const [label, o] of cases) {
    it(`${label} is a closed, consistently oriented manifold with positive volume`, async () => {
      const mesh = await buildBinMesh(spec(o));
      expect(mesh.indices.length % 3).toBe(0);
      expect(edgeProblems(mesh)).toBe(0);
      expect(signedVolume(mesh)).toBeGreaterThan(0);
      withSolids((make) => {
        const m = make(spec(o));
        expect(m.genus()).toBe(0);
        expect(signedVolume(mesh)).toBeCloseTo(m.volume(), 0);
      });
    });
  }

  it('keeps a 1x1 bin to a few thousand triangles', async () => {
    const mesh = await buildBinMesh(spec({ widthUnits: 1, depthUnits: 1, heightUnits: 5 }));
    expect(mesh.indices.length / 3).toBeLessThan(5000);
  });
});

describe('foot profile', () => {
  it('is 35.6 at the bottom, 37.2 through the vertical run and 41.5 at 4.75 mm', async () => {
    const mesh = await buildBinMesh(spec({ widthUnits: 1, depthUnits: 1, heightUnits: 3, stackingLip: false }));
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (mesh.positions[i + 2] === 0) {
        lo = Math.min(lo, mesh.positions[i]!);
        hi = Math.max(hi, mesh.positions[i]!);
      }
    }
    expect(hi - lo).toBeCloseTo(35.6, 3);
    withSolids((make) => {
      const m = make(spec({ widthUnits: 1, depthUnits: 1, heightUnits: 3, stackingLip: false }));
      expect(sliceWidth(m, 0.4)).toBeCloseTo(36.4, 3); // halfway up the bottom chamfer
      expect(sliceWidth(m, 1.7)).toBeCloseTo(37.2, 3);
      expect(sliceWidth(m, 2.6)).toBeCloseTo(37.2, 2);
      expect(sliceWidth(m, 4.7)).toBeCloseTo(41.4, 3); // 0.05 below the top of the 45 degree chamfer
      expect(sliceWidth(m, 4.75)).toBeCloseTo(41.5, 2);
      expect(sliceWidth(m, 10)).toBeCloseTo(41.5, 3);
    });
  });

  it('leaves a gap between the feet of neighbouring cells below 4.75 mm', () => {
    withSolids((make) => {
      const m = make(spec({ widthUnits: 2, depthUnits: 1, heightUnits: 3 }));
      expect(inside(m, 1, 0, 0)).toBe(false);
      expect(inside(m, 4.5, 0, 0)).toBe(false);
      expect(inside(m, 1, -21, 0)).toBe(true);
      expect(inside(m, 1, 21, 0)).toBe(true);
      expect(inside(m, 5.5, 0, 0)).toBe(true); // solid floor joins the cells
    });
  });
});

describe('hollow body', () => {
  it('has no material at the centre at mid-height and a solid floor below 7 mm', () => {
    withSolids((make) => {
      const m = make(spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false }));
      expect(inside(m, 20, 0, 0)).toBe(false);
      expect(inside(m, 6.5, 0, 0)).toBe(true);
      expect(inside(m, 7.2, 0, 0)).toBe(false);
      // Inside the 1.2 mm wall at mid-height.
      expect(inside(m, 20, 41.75 - 0.6, 0)).toBe(true);
      expect(inside(m, 20, 41.75 - 1.4, 0)).toBe(false);
    });
  });

  it('uses far less material than a solid block', async () => {
    const mesh = await buildBinMesh(spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false }));
    expect(signedVolume(mesh)).toBeLessThan(0.3 * 83.5 * 83.5 * 35);
  });
});

describe('stacking lip', () => {
  /** Volume shared by the lower bin and the upper bins placed on top of it. */
  function overlap(lower: BinSpec, uppers: Array<[BinSpec, number, number]>): number {
    return withSolids((make, keep) => {
      const l = make(lower);
      const top = lower.heightUnits * UNIT_HEIGHT;
      const us = uppers.map(([s, dx, dy]) => keep(make(s).translate(dx, dy, top)));
      const u = keep(wasm.Manifold.union(us));
      return keep(l.intersect(u)).volume();
    });
  }

  it('takes a bin of the same footprint without interference', () => {
    const lower = spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: true });
    expect(overlap(lower, [[lower, 0, 0]])).toBeLessThan(1);
  });

  it('takes the same footprint with the thickest wall, which has no support slope', () => {
    const lower = spec({ widthUnits: 1, depthUnits: 2, heightUnits: 3, wallThickness: 2.6, dividersX: [0.5] });
    expect(overlap(lower, [[lower, 0, 0]])).toBeLessThan(1);
  });

  it('takes four 1x1 bins on a 2x2', () => {
    const lower = spec({ widthUnits: 2, depthUnits: 2, heightUnits: 4, stackingLip: true, dividersX: [0.5], dividersY: [0.5] });
    const one = spec({ widthUnits: 1, depthUnits: 1, heightUnits: 3 });
    const h = GRID_PITCH / 2;
    expect(
      overlap(lower, [
        [one, -h, -h],
        [one, h, -h],
        [one, -h, h],
        [one, h, h],
      ]),
    ).toBeLessThan(1);
  });

  it('retains a stacked bin pushed 1.5 mm sideways', () => {
    const lower = spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: true });
    expect(overlap(lower, [[lower, 1.5, 0]])).toBeGreaterThan(1);
    expect(overlap(lower, [[lower, 0, -1.5]])).toBeGreaterThan(1);
  });

  it('keeps the recess floor open at the body top and a lip wall at the rim', () => {
    withSolids((make) => {
      const m = make(spec({ widthUnits: 1, depthUnits: 1, heightUnits: 5, stackingLip: true }));
      const top = 35;
      // Lip base is 2.6 mm thick: material at inset 2.7 from the grid line, none at 3.0.
      expect(inside(m, top + 0.05, 21 - 2.75, 0)).toBe(true);
      expect(inside(m, top + 0.05, 21 - 3.0, 0)).toBe(false);
      // Recess vertical run at inset 2.15.
      expect(inside(m, top + 1.5, 21 - 2.1, 0)).toBe(true);
      expect(inside(m, top + 1.5, 21 - 2.2, 0)).toBe(false);
      // The lip top keeps a 0.3 mm flat: material at inset 0.5, none at 0.6.
      expect(inside(m, top + 4.35, 21 - 0.5, 0)).toBe(true);
      expect(inside(m, top + 4.35, 21 - 0.6, 0)).toBe(false);
      // The support slope: 1 mm below the top, the wall reaches inset 1.85 from the grid line.
      expect(inside(m, top - 1, 21 - 1.8, 0)).toBe(true);
      expect(inside(m, top - 1, 21 - 1.95, 0)).toBe(false);
    });
  });
});

describe('dividers', () => {
  const base = { widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false } as const;

  it('add about wall thickness x interior depth x interior height of material', async () => {
    const plain = signedVolume(await buildBinMesh(spec(base)));
    const divided = signedVolume(await buildBinMesh(spec({ ...base, dividersX: [0.5] })));
    const t = 1.2;
    const expected = t * (83.5 - 2 * t) * (35 - FLOOR_TOP);
    expect(divided - plain).toBeGreaterThan(expected * 0.98);
    expect(divided - plain).toBeLessThan(expected * 1.02);
  });

  it('put material at the interior centre and stop at the requested height', () => {
    withSolids((make) => {
      const m = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 0.5 }));
      expect(inside(m, 10, 0, 0)).toBe(true);
      expect(inside(m, 10, 0, 30)).toBe(true);
      expect(inside(m, 10, 5, 0)).toBe(false);
      const zTop = FLOOR_TOP + 0.5 * (35 - FLOOR_TOP);
      expect(inside(m, zTop - 0.1, 0, 0)).toBe(true);
      expect(inside(m, zTop + 0.1, 0, 0)).toBe(false);
    });
  });

  it('sweep up into the wall in a 3 mm quarter circle when lower than the body top', () => {
    withSolids((make) => {
      // Divider along Y at x = 0, top at 21 mm. The inside wall faces are at y = +-40.55.
      const m = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 0.5 }));
      const zTop = 21;
      const w = 40.55;
      for (const side of [1, -1]) {
        // 1 mm above the divider top the sweep is 0.76 mm out from the wall.
        expect(inside(m, zTop + 1, 0, side * (w - 0.5))).toBe(true);
        expect(inside(m, zTop + 1, 0, side * (w - 1.0))).toBe(false);
        // Just above the divider top it reaches almost the full 3 mm.
        expect(inside(m, zTop + 0.05, 0, side * (w - 2.3))).toBe(true);
        // It ends 3 mm up, and is only as thick as the divider.
        expect(inside(m, zTop + 3.1, 0, side * (w - 0.1))).toBe(false);
        expect(inside(m, zTop + 1, 1, side * (w - 0.5))).toBe(false);
      }
      expect(m.genus()).toBe(0);
    });
  });

  it('sweep up on dividers running along X too', () => {
    withSolids((make) => {
      const m = make(spec({ ...base, dividersY: [0.5], dividerHeightRatio: 0.5 }));
      expect(inside(m, 22, 40.55 - 0.5, 0)).toBe(true);
      expect(inside(m, 22, -(40.55 - 0.5), 0)).toBe(true);
      expect(inside(m, 22, 40.55 - 1.0, 0)).toBe(false);
    });
  });

  it('have no sweep at full height, and a smaller one when there is little room above', () => {
    withSolids((make) => {
      const full = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 1 }));
      expect(inside(full, 35.05, 0, 40)).toBe(false);
      // 28 mm of interior height at 95% leaves 1.4 mm above the divider top at
      // 33.6, so the sweep is 1.4 mm. Without a lip the wall is straight, so
      // these probes see the sweep alone: at z = 34 it is 0.42 mm out from the
      // wall, where a full 3 mm sweep would be 1.5 mm out.
      const near = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 0.95 }));
      expect(inside(near, 34, 0, 40.55 - 0.2)).toBe(true);
      expect(inside(near, 34, 0, 40.55 - 0.8)).toBe(false);
      // With 0.28 mm of room the sweep is left out altogether.
      const tight = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 0.99 }));
      expect(inside(tight, 34.9, 0, 40.55 - 0.05)).toBe(false);
    });
  });

  const swept: Array<[string, Partial<BinSpec>]> = [
    ['1x1x3U, thin walls, crossing dividers', { widthUnits: 1, depthUnits: 1, heightUnits: 3, wallThickness: 0.8, dividersX: [0.5], dividersY: [0.5], dividerHeightRatio: 0.5 }],
    ['2x1x4U, thickest walls, dividers beside the corners', { widthUnits: 2, depthUnits: 1, heightUnits: 4, wallThickness: 2.6, dividersX: [0.02, 0.98], dividersY: [0.02], dividerHeightRatio: 0.9 }],
    ['3x2x6U, no lip, low dividers', { widthUnits: 3, depthUnits: 2, heightUnits: 6, stackingLip: false, dividersX: [0.3, 0.7], dividersY: [0.5], dividerHeightRatio: 0.1 }],
  ];
  for (const [label, o] of swept) {
    it(`with a sweep, ${label} is a closed manifold that still takes a stacked bin`, async () => {
      const mesh = await buildBinMesh(spec(o));
      expect(edgeProblems(mesh)).toBe(0);
      expect(signedVolume(mesh)).toBeGreaterThan(0);
      withSolids((make, keep) => {
        const m = make(spec(o));
        expect(m.genus()).toBe(0);
        const above = keep(make(spec(o)).translate(0, 0, o.heightUnits! * UNIT_HEIGHT));
        expect(keep(m.intersect(above)).volume()).toBeLessThan(1);
      });
    });
  }

  it('runs dividersY along X at their fraction of the interior depth', () => {
    withSolids((make) => {
      const m = make(spec({ ...base, dividersY: [0.25] }));
      const innerD = 83.5 - 2.4;
      const y = -innerD / 2 + 0.25 * innerD;
      expect(inside(m, 20, 0, y)).toBe(true);
      expect(inside(m, 20, 0, y + 1)).toBe(false);
      expect(inside(m, 20, 30, y)).toBe(true);
    });
  });

  it('never rise above the body top into the lip recess', () => {
    withSolids((make) => {
      const m = make(spec({ ...base, stackingLip: true, dividersX: [0.5], dividersY: [0.5], dividerHeightRatio: 1 }));
      expect(inside(m, 34.9, 0, 0)).toBe(true);
      expect(inside(m, 35.05, 0, 0)).toBe(false);
      expect(inside(m, 36, 0, 20)).toBe(false);
    });
  });
});

describe('file export', () => {
  const s = spec({ widthUnits: 1, depthUnits: 2, heightUnits: 4, name: 'Export & test <1x2>' });

  it('writes a 3MF package that matches the mesh', async () => {
    const mesh = await buildBinMesh(s);
    const files = unzipSync(await exportBin3mf(s));
    expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
    expect(strFromU8(files['_rels/.rels']!)).toContain('Target="/3D/3dmodel.model"');
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('Extension="model"');
    const xml = strFromU8(files['3D/3dmodel.model']!);
    expect(xml).toContain('unit="millimeter"');
    const verts = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)];
    const tris = [...xml.matchAll(/<triangle v1="\d+" v2="\d+" v3="\d+"\/>/g)];
    expect(verts.length).toBe(mesh.positions.length / 3);
    expect(tris.length).toBe(mesh.indices.length / 3);
    expect(Math.min(...verts.map((v) => Number(v[3])))).toBe(0);
    expect(xml).toContain('Export &amp; test &lt;1x2&gt;');
  });

  it('writes a binary STL of 84 + 50 bytes per triangle', async () => {
    const mesh = await buildBinMesh(s);
    const stl = await exportBinStl(s);
    const tris = mesh.indices.length / 3;
    expect(stl.length).toBe(84 + 50 * tris);
    expect(new DataView(stl.buffer, stl.byteOffset).getUint32(80, true)).toBe(tris);
  });
});

describe('input validation', () => {
  const bad: Array<[string, Partial<BinSpec>, RegExp]> = [
    ['fractional width', { widthUnits: 1.5 }, /widthUnits/],
    ['zero depth', { depthUnits: 0 }, /depthUnits/],
    ['too short', { heightUnits: 1 }, /heightUnits/],
    ['fractional height', { heightUnits: 3.5 }, /heightUnits/],
    ['thin wall', { wallThickness: 0.5 }, /wallThickness/],
    ['thick wall', { wallThickness: 3 }, /wallThickness/],
    ['NaN wall', { wallThickness: NaN }, /wallThickness/],
    ['divider at 0', { dividersX: [0] }, /dividersX/],
    ['divider at 1', { dividersY: [1] }, /dividersY/],
    ['zero divider height', { dividerHeightRatio: 0 }, /dividerHeightRatio/],
    ['divider height above 1', { dividerHeightRatio: 1.1 }, /dividerHeightRatio/],
  ];
  for (const [label, o, msg] of bad) {
    it(`rejects ${label}`, async () => {
      await expect(buildBinMesh(spec(o))).rejects.toThrow(msg);
      await expect(exportBin3mf(spec(o))).rejects.toThrow(msg);
    });
  }
});

describe('speed', () => {
  it('rebuilds a 2x2x5U lipped bin with dividers quickly once the kernel is warm', async () => {
    const s = spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, dividersX: [0.5], dividersY: [0.5] });
    await buildBinMesh(s);
    const runs = 10;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) await buildBinMesh(s);
    const ms = (performance.now() - t0) / runs;
    console.log(`2x2x5U lipped bin with dividers: ${ms.toFixed(1)} ms per build`);
    expect(ms).toBeLessThan(100);
  });
});

describe('reported inside sizes', () => {
  it('match where the walls and dividers really are in the mesh', async () => {
    for (const stackingLip of [true, false]) {
      const spec = newBin('a', { widthUnits: 3, depthUnits: 2, heightUnits: 4, wallThickness: 1.6, stackingLip, dividersX: [0.3, 0.7], dividersY: [0.5] });
      const mesh = await buildBinMesh(spec);
      const inside = interiorSize(spec);
      // Every face the size text measures between must be a real vertical
      // face of the model: look for mesh corners on it, a little above the floor.
      const hasFace = (axis: 0 | 1, at: number) => {
        for (let i = 0; i < mesh.positions.length; i += 3) {
          const z = mesh.positions[i + 2]!;
          if (z > FLOOR_TOP + 0.5 && z < spec.heightUnits * UNIT_HEIGHT - 2 && Math.abs(mesh.positions[i + axis]! - at) < 1e-3) return true;
          if (Math.abs(z - FLOOR_TOP) < 1e-3 && Math.abs(mesh.positions[i + axis]! - at) < 1e-3) return true;
        }
        return false;
      };
      for (const [start, end] of inside.columns) {
        expect(hasFace(0, -inside.width / 2 + start), `column face at ${start}`).toBe(true);
        expect(hasFace(0, -inside.width / 2 + end), `column face at ${end}`).toBe(true);
      }
      for (const [start, end] of inside.rows) {
        expect(hasFace(1, -inside.depth / 2 + start), `row face at ${start}`).toBe(true);
        expect(hasFace(1, -inside.depth / 2 + end), `row face at ${end}`).toBe(true);
      }
      // The floor is where the inside height is measured from, and nothing solid sits just above it mid-compartment.
      let top = -Infinity;
      for (let i = 2; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i]!);
      expect(top - FLOOR_TOP).toBeCloseTo(inside.heightToTop, 3);
    }
  });
});
