import { strFromU8, unzipSync } from 'fflate';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { FLOOR_TOP, GRID_PITCH, UNIT_HEIGHT } from '../constants';
import { newBin } from '../defaults';
import { interiorSize } from '../layout';
import type { BinSpec, MeshData } from '../types';
import { buildBinManifold, dividerTopProfile } from './bin';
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

  describe('scallop', () => {
    // 2x2x5U without a lip: the divider rises from the floor top at 7 mm to 35 mm, 28 mm.
    // A 10% / 50% scallop puts the dip at 32.2 mm at the walls and 21 mm in the middle.
    const dip = { startDepthRatio: 0.1, middleDepthRatio: 0.5 };
    const scalloped: Partial<BinSpec> = { ...base, dividersX: [0.5], dividerScallop: dip };
    const w = 40.55; // half the clear length between the walls

    it('follows a parabola from the walls down to the middle', () => {
      withSolids((make) => {
        const m = make(spec(scalloped));
        // Top of the divider at the middle, a quarter of the way out, and 4.5 mm short of a wall.
        for (const [y, top] of [[0, 21], [w / 2, 21 + 11.2 / 4], [-(w - 4.5), 21 + 11.2 * ((w - 4.5) / w) ** 2]] as const) {
          expect(inside(m, top - 0.1, 0, y), `material just below the dip at y = ${y}`).toBe(true);
          expect(inside(m, top + 0.1, 0, y), `nothing just above the dip at y = ${y}`).toBe(false);
        }
        expect(m.genus()).toBe(0);
      });
    });

    it('rises into the wall with a rounded join, and stays only as thick as the divider', () => {
      withSolids((make) => {
        const m = make(spec(scalloped));
        for (const side of [1, -1]) {
          // At the wall the parabola is 32.2 mm high; the join lifts the edge to about 33.3 mm there.
          expect(inside(m, 32.4, 0, side * (w - 0.1))).toBe(true); // above the parabola, so only the join can be here
          expect(inside(m, 33.6, 0, side * (w - 0.1))).toBe(false); // but not beyond the join's top
          expect(inside(m, 32.4, 0, side * (w - 4))).toBe(false); // and clear of it a little further in
          expect(inside(m, 32.4, 1, side * (w - 0.1))).toBe(false); // only as thick as the divider
        }
      });
    });

    it('never reaches above the body top into the lip recess, even lowered and joined to the walls', () => {
      withSolids((make) => {
        const m = make(spec({ ...base, stackingLip: true, dividersX: [0.5], dividerHeightRatio: 0.95, dividerScallop: { startDepthRatio: 0.02, middleDepthRatio: 0.5 } }));
        for (const y of [0, 20, 38, -38]) expect(inside(m, 35.05, 0, y), `recess at y = ${y}`).toBe(false);
        expect(inside(m, 31, 0, 38), 'the divider is there below its dip').toBe(true);
      });
    });

    it('applies to dividers running along X too', () => {
      withSolids((make) => {
        const m = make(spec({ ...base, dividersY: [0.5], dividerScallop: dip }));
        expect(inside(m, 20.9, 0, 0)).toBe(true);
        expect(inside(m, 21.1, 0, 0)).toBe(false);
        expect(inside(m, 21.1, 20, 0)).toBe(true); // 20 mm out the top is already at 23.7 mm
      });
    });

    it('measures depth from the lowered divider top, not from the body top', () => {
      withSolids((make) => {
        // Divider top at 50%: 21 mm. Middle dip 50% of the 14 mm divider: 14 mm.
        const m = make(spec({ ...base, dividersX: [0.5], dividerHeightRatio: 0.5, dividerScallop: { startDepthRatio: 0, middleDepthRatio: 0.5 } }));
        expect(inside(m, 13.9, 0, 0)).toBe(true);
        expect(inside(m, 14.1, 0, 0)).toBe(false);
      });
    });
  });

  describe('divider top profile', () => {
    const turn = (p: Array<[number, number]>, i: number) => {
      const a = Math.atan2(p[i]![1] - p[i - 1]![1], p[i]![0] - p[i - 1]![0]);
      const b = Math.atan2(p[i + 1]![1] - p[i]![1], p[i + 1]![0] - p[i]![0]);
      return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    };

    it('without a dip is a flat top whose ends sweep up a full 3 mm into the walls', () => {
      const p = dividerTopProfile(40, 21, 21, 35);
      expect(p[0]).toEqual([-40, 24]);
      expect(p[p.length - 1]).toEqual([40, 24]);
      expect(Math.max(...p.map(([, y]) => y))).toBeCloseTo(24, 9);
      expect(p.some(([x, y]) => Math.abs(x) < 36 && Math.abs(y - 21) > 1e-9)).toBe(false);
    });

    it('is mirrored, lowest in the middle, and rising all the way to each wall', () => {
      const p = dividerTopProfile(40.55, 32.2, 21, 35);
      const n = p.length;
      for (let i = 0; i < n; i++) {
        expect(p[i]![0]).toBeCloseTo(-p[n - 1 - i]![0], 9);
        expect(p[i]![1]).toBeCloseTo(p[n - 1 - i]![1], 9);
      }
      const mid = p.findIndex(([x]) => Math.abs(x) < 1e-9);
      expect(p[mid]![1]).toBeCloseTo(21, 9);
      for (let i = mid + 1; i < n; i++) expect(p[i]![1]).toBeGreaterThan(p[i - 1]![1]);
    });

    it('has no corner: the arc is tangent to the parabola and arrives at the wall straight up', () => {
      for (const [wallTop, middleTop] of [[32.2, 21], [30, 12], [20, 20], [34, 8]] as const) {
        const p = dividerTopProfile(40.55, wallTop, middleTop, 35);
        // Neighbouring segments never turn more than the arc's own 7.5 degree step.
        for (let i = 1; i < p.length - 1; i++) expect(turn(p, i), `turn at point ${i} for ${wallTop}/${middleTop}`).toBeLessThan((9 * Math.PI) / 180);
        const [x1, y1] = p[p.length - 2]!;
        const [x2, y2] = p[p.length - 1]!;
        expect(Math.atan2(y2 - y1, x2 - x1)).toBeGreaterThan((80 * Math.PI) / 180);
        expect(x2).toBeCloseTo(40.55, 9);
      }
    });

    it('never rises above the ceiling, and shrinks or drops the join when there is little room', () => {
      for (const [wallTop, middleTop] of [[34.9, 20], [34.7, 34.7], [32, 10], [35, 10], [30, 30]] as const) {
        const p = dividerTopProfile(40.55, wallTop, middleTop, 35);
        expect(Math.max(...p.map(([, y]) => y))).toBeLessThanOrEqual(35 + 1e-9);
      }
      expect(dividerTopProfile(40, 34.9, 34.9, 35)[0]).toEqual([-40, 34.9]); // 0.1 mm of room: no join
      expect(dividerTopProfile(40, 34, 34, 35)[0]![1]).toBeCloseTo(35, 9); // 1 mm of room: a 1 mm join
    });
  });

  const swept: Array<[string, Partial<BinSpec>]> = [
    ['1x1x3U, scalloped with the deepest dip, crossing dividers', { widthUnits: 1, depthUnits: 1, heightUnits: 3, wallThickness: 0.8, dividersX: [0.5], dividersY: [0.5], dividerScallop: { startDepthRatio: 0.9, middleDepthRatio: 0.9 } }],
    ['2x2x5U, gentle scallop, no lip', { widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false, dividersX: [0.25, 0.5, 0.75], dividersY: [0.5], dividerScallop: { startDepthRatio: 0, middleDepthRatio: 0.4 } }],
    ['3x2x6U, scallop under a lowered divider top, thickest walls', { widthUnits: 3, depthUnits: 2, heightUnits: 6, wallThickness: 2.6, dividersX: [0.02, 0.5], dividersY: [0.5], dividerHeightRatio: 0.7, dividerScallop: { startDepthRatio: 0.1, middleDepthRatio: 0.6 } }],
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

describe('divider width and rounded compartments', () => {
  const vol = (s: BinSpec) => withSolids((make) => make(s).volume());
  const sharp: Partial<BinSpec> = { widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false, dividersX: [0.5], dividersY: [0.5] };

  it('builds exactly as before when no width or corners are set, or they are set to the old values', () => {
    const old = vol(spec(sharp));
    expect(vol(spec({ ...sharp, dividerThickness: 1.2 }))).toBeCloseTo(old, 6);
    expect(vol(spec({ ...sharp, compartmentCorners: { wallRadiusRatio: 0, centreRadiusRatio: 0 } }))).toBeCloseTo(old, 6);
  });

  it('makes a divider as thick as asked, independent of the wall', () => {
    const one: Partial<BinSpec> = { widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false, dividersX: [0.5] };
    withSolids((make) => {
      const m = make(spec({ ...one, dividerThickness: 6 }));
      for (const y of [0, 30, -30]) {
        expect(inside(m, 20, 2.9, y)).toBe(true);
        expect(inside(m, 20, -2.9, y)).toBe(true);
        expect(inside(m, 20, 3.1, y)).toBe(false);
        expect(inside(m, 20, -3.1, y)).toBe(false);
      }
    });
    // 4.8 mm more divider, 81.1 mm long, from the floor top at 7 mm to 35 mm.
    const gain = vol(spec({ ...one, dividerThickness: 6 })) - vol(spec(one));
    expect(gain).toBeGreaterThan(4.8 * 81.1 * 28 * 0.98);
    expect(gain).toBeLessThan(4.8 * 81.1 * 28 * 1.02);
  });

  // 1x1 bin, 1.2 mm walls: 39.1 mm inside. Dividers 5 mm thick at the middle leave four
  // 17.05 mm compartments; fully rounded they are round holes of radius 8.525 centred 11.025 mm out.
  const round: Partial<BinSpec> = { widthUnits: 1, depthUnits: 1, heightUnits: 3, stackingLip: false, dividersX: [0.5], dividersY: [0.5], dividerThickness: 5 };
  const fullyRound = { wallRadiusRatio: 1, centreRadiusRatio: 1 };

  it('turns square compartments into round holes', () => {
    withSolids((make) => {
      const m = make(spec({ ...round, compartmentCorners: fullyRound }));
      const c = 11.025;
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        expect(inside(m, 15, sx * c, sy * c), 'hole centre is empty').toBe(false);
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
          const along = (d: number) => [sx * c + (dx * d) / Math.SQRT2, sy * c + (dy * d) / Math.SQRT2] as const;
          expect(inside(m, 15, ...along(8.3)), `inside the circle toward ${dx},${dy} of hole ${sx},${sy}`).toBe(false);
          expect(inside(m, 15, ...along(8.8)), `outside the circle toward ${dx},${dy} of hole ${sx},${sy}`).toBe(true);
        }
      }
      expect(m.genus()).toBe(0);
    });
  });

  it('adds the four corners of material to the volume', () => {
    // Each hole loses 4 * (1 - pi/4) * r^2 of corner, over the 14 mm from the floor top to the body top.
    // Some of that is already inside the cavity's own rounded bin corners, so allow for it.
    const r = 8.525;
    const gain = vol(spec({ ...round, compartmentCorners: fullyRound })) - vol(spec(round));
    const corners = 4 * (4 - Math.PI) * r * r * 14;
    expect(gain).toBeGreaterThan(corners * 0.93);
    expect(gain).toBeLessThan(corners * 1.02);
  });

  it('makes oblong holes when the corners at the walls and where dividers cross differ', () => {
    withSolids((make) => {
      const m = make(spec({ ...round, compartmentCorners: { wallRadiusRatio: 1, centreRadiusRatio: 0 } }));
      // The crossing corner of the hole in the back right stays sharp; the corner at the bin's own corner is rounded.
      expect(inside(m, 15, 2.5 + 0.21, 2.5 + 0.21)).toBe(false);
      expect(inside(m, 15, 19.55 - 0.21, 19.55 - 0.21)).toBe(true);
      expect(inside(m, 15, 2.5 + 0.21, 19.55 - 0.21), 'corner at the wall beside the divider').toBe(true);
    });
  });

  it('rounds corners at a lowered divider height, cut to that height', () => {
    withSolids((make) => {
      const m = make(spec({ ...round, dividerHeightRatio: 0.5, compartmentCorners: fullyRound }));
      expect(inside(m, 13.9, 4.8, 4.8)).toBe(true); // the corner fill where dividers cross, at the 14 mm divider top
      expect(inside(m, 14.1, 4.8, 4.8)).toBe(false);
      expect(inside(m, 13.9, 0, 0)).toBe(true);
      expect(inside(m, 14.1, 0, 0)).toBe(false);
    });
  });

  it('stays below the body top under a lip, so another bin still stacks', () => {
    const lipped = spec({ ...round, stackingLip: true, compartmentCorners: fullyRound });
    withSolids((make, keep) => {
      const m = make(lipped);
      expect(inside(m, 20.9, 4.8, 4.8)).toBe(true);
      expect(inside(m, 21.05, 4.8, 4.8)).toBe(false);
      expect(inside(m, 21.05, 17.25, 17.25)).toBe(false);
      const above = keep(make(lipped).translate(0, 0, 21));
      expect(keep(m.intersect(above)).volume()).toBeLessThan(1);
    });
  });

  const valid: Array<[string, Partial<BinSpec>]> = [
    ['thickest dividers beside the walls', { widthUnits: 2, depthUnits: 2, heightUnits: 5, dividerThickness: 20, dividersX: [0.02, 0.98], dividersY: [0.5], compartmentCorners: fullyRound }],
    ['dividers so close they merge', { widthUnits: 2, depthUnits: 2, heightUnits: 5, dividerThickness: 10, dividersX: [0.45, 0.55], dividersY: [0.5], compartmentCorners: fullyRound }],
    ['long compartments (stadium holes)', { widthUnits: 3, depthUnits: 1, heightUnits: 4, dividerThickness: 4, dividersX: [1 / 3, 2 / 3], compartmentCorners: fullyRound }],
    ['thinnest walls and dividers', { widthUnits: 2, depthUnits: 2, heightUnits: 4, wallThickness: 0.8, dividerThickness: 0.8, dividersX: [0.5], dividersY: [0.5], compartmentCorners: { wallRadiusRatio: 0.5, centreRadiusRatio: 0.5 } }],
    ['deepest scallop', { widthUnits: 2, depthUnits: 2, heightUnits: 5, dividerThickness: 3, dividersX: [0.5], dividersY: [0.5], dividerScallop: { startDepthRatio: 0.9, middleDepthRatio: 0.9 }, compartmentCorners: fullyRound }],
    ['lowest dividers', { widthUnits: 2, depthUnits: 2, heightUnits: 5, dividerThickness: 6, dividerHeightRatio: 0.1, dividersX: [0.5], dividersY: [0.5], compartmentCorners: fullyRound }],
    ['uneven dividers, different curves, lowered, scalloped, lipped', { widthUnits: 3, depthUnits: 2, heightUnits: 6, wallThickness: 2.6, dividerThickness: 4, dividerHeightRatio: 0.8, dividersX: [0.1, 0.35, 0.9], dividersY: [0.2], dividerScallop: { startDepthRatio: 0.1, middleDepthRatio: 0.6 }, compartmentCorners: { wallRadiusRatio: 0.7, centreRadiusRatio: 0.3 } }],
  ];
  for (const [label, o] of valid) {
    it(`builds a closed manifold that still takes a stacked bin: ${label}`, async () => {
      const mesh = await buildBinMesh(spec(o));
      expect(edgeProblems(mesh)).toBe(0);
      expect(signedVolume(mesh)).toBeGreaterThan(0);
      withSolids((make, keep) => {
        const m = make(spec(o));
        expect(m.genus()).toBe(0);
        const above = keep(make(spec(o)).translate(0, 0, (o.heightUnits ?? 5) * UNIT_HEIGHT));
        expect(keep(m.intersect(above)).volume()).toBeLessThan(1);
      });
    });
  }

  it('rebuilds a lipped 2x2x5U bin with thick dividers and round corners quickly', async () => {
    const s = spec({ widthUnits: 2, depthUnits: 2, heightUnits: 5, dividerThickness: 6, dividersX: [1 / 3, 2 / 3], dividersY: [1 / 3, 2 / 3], compartmentCorners: fullyRound });
    await buildBinMesh(s);
    const runs = 10;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) await buildBinMesh(s);
    const ms = (performance.now() - t0) / runs;
    console.log(`2x2x5U lipped bin with round holes: ${ms.toFixed(1)} ms per build`);
    expect(ms).toBeLessThan(100);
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
    ['divider thinner than two lines', { dividerThickness: 0.5 }, /dividerThickness/],
    ['divider thicker than 20 mm', { dividerThickness: 25 }, /dividerThickness/],
    ['corner ratio below 0', { compartmentCorners: { wallRadiusRatio: -0.1, centreRadiusRatio: 0 } }, /wallRadiusRatio/],
    ['corner ratio above 1', { compartmentCorners: { wallRadiusRatio: 0, centreRadiusRatio: 1.5 } }, /centreRadiusRatio/],
    ['scallop deeper than 90%', { dividerScallop: { startDepthRatio: 0, middleDepthRatio: 0.95 } }, /dividerScallop/],
    ['scallop deepest at the walls', { dividerScallop: { startDepthRatio: 0.5, middleDepthRatio: 0.2 } }, /dividerScallop/],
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
    for (const [stackingLip, dividerThickness] of [[true, undefined], [false, undefined], [true, 4], [false, 4]] as const) {
      const spec = newBin('a', { widthUnits: 3, depthUnits: 2, heightUnits: 4, wallThickness: 1.6, stackingLip, dividersX: [0.3, 0.7], dividersY: [0.5], ...(dividerThickness ? { dividerThickness } : {}) });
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
