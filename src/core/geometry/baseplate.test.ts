import { strFromU8, unzipSync } from 'fflate';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BaseplatePiece } from '../baseplate';
import { newBin } from '../defaults';
import { buildBaseplateManifold, SOCKET_HEIGHT } from './baseplate';
import { buildBinManifold } from './bin';
import { buildBaseplateMesh, exportBaseplate } from './index';
import { getKernel } from './kernel';

let wasm: ManifoldToplevel;
beforeAll(async () => {
  wasm = await getKernel();
});

const piece = (o: Partial<BaseplatePiece> = {}): BaseplatePiece => ({ col: 0, row: 0, cols: 2, rows: 1, padLeft: 0, padRight: 0, padFront: 0, padBack: 0, ...o });

function withPlate<T>(p: BaseplatePiece, floorMm: number, fn: (m: Manifold, keep: (m: Manifold) => Manifold) => T): T {
  const owned: Manifold[] = [];
  const keep = (m: Manifold) => {
    owned.push(m);
    return m;
  };
  try {
    return fn(keep(buildBaseplateManifold(wasm, p, floorMm)), keep);
  } finally {
    for (const m of owned) m.delete();
  }
}

function inside(m: Manifold, z: number, x: number, y: number): boolean {
  const cs = m.slice(z);
  try {
    return cs.windingNumber([[x, y]])[0] === 1;
  } finally {
    cs.delete();
  }
}

describe('baseplate piece', () => {
  it('is cells x 42 mm plus its margins, 4.65 mm tall as an open frame, centred on z = 0', () => {
    withPlate(piece({ padLeft: 2, padBack: 18 }), 0, (m) => {
      const b = m.boundingBox();
      expect(b.max[0] - b.min[0]).toBeCloseTo(86, 4);
      expect(b.max[1] - b.min[1]).toBeCloseTo(60, 4);
      expect(b.min[0]).toBeCloseTo(-43, 4);
      expect(b.min[2]).toBeCloseTo(0, 6);
      expect(b.max[2]).toBeCloseTo(4.65, 4);
      expect(m.volume()).toBeGreaterThan(0);
    });
  });

  it('follows the receiving profile: 36.3 wide at the bottom, 37.7 through the vertical run, 42 at the top', () => {
    withPlate(piece({ cols: 1 }), 0, (m) => {
      // Half widths of the opening from the cell centre: 18.15, 18.85, then out to 21.
      expect(inside(m, 0.05, 18.0, 0)).toBe(false);
      expect(inside(m, 0.05, 18.3, 0)).toBe(true);
      expect(inside(m, 1.5, 18.75, 0)).toBe(false);
      expect(inside(m, 1.5, 18.95, 0)).toBe(true);
      expect(inside(m, 3.5, 19.75, 0)).toBe(false); // 1 mm up the 45 degree chamfer
      expect(inside(m, 3.5, 19.95, 0)).toBe(true);
      expect(inside(m, 4.6, 20.85, 0)).toBe(false);
    });
  });

  it('is open through the middle without a floor and closed with one', () => {
    withPlate(piece(), 0, (m) => {
      expect(inside(m, 0.05, -21, 0)).toBe(false);
      expect(m.genus()).toBe(2); // one hole per cell
    });
    withPlate(piece(), 3.5, (m) => {
      expect(inside(m, 3.4, -21, 0)).toBe(true);
      expect(inside(m, 3.6, -21, 0)).toBe(false);
      expect(m.boundingBox().max[2]).toBeCloseTo(3.5 + SOCKET_HEIGHT, 4);
      expect(m.genus()).toBe(0);
    });
  });

  it('leaves the margins solid and puts the cells beside them', () => {
    // 10 mm left and 6 mm front of one cell: the piece is 52 x 48, the cell centre at (5, 3).
    withPlate(piece({ cols: 1, padLeft: 10, padFront: 6 }), 0, (m) => {
      expect(inside(m, 2, -21, 0)).toBe(true); // in the left margin
      expect(inside(m, 2, 5, -21)).toBe(true); // in the front margin
      expect(inside(m, 2, 5, 3)).toBe(false); // cell centre
      expect(inside(m, 1.5, 5 + 18.75, 3)).toBe(false);
      expect(inside(m, 1.5, 5 + 18.95, 3)).toBe(true);
    });
  });

  it('seats a bin without interference and holds it sideways', () => {
    for (const floor of [0, 3.5]) {
      withPlate(piece({ padLeft: 4 }), floor, (m, keep) => {
        // The piece is 88 wide, so its two cells are centred 2 mm right of the origin.
        const bin = keep(buildBinManifold(wasm, newBin('b', { widthUnits: 2, depthUnits: 1, heightUnits: 3 })));
        const seated = keep(bin.translate(2, 0, floor));
        expect(keep(m.intersect(seated)).volume()).toBeLessThan(0.5);
        const pushed = keep(bin.translate(2 + 1.5, 0, floor));
        expect(keep(m.intersect(pushed)).volume()).toBeGreaterThan(1);
      });
    }
  });

  it('rejects a piece without whole cells and a negative floor', () => {
    expect(() => buildBaseplateManifold(wasm, piece({ cols: 0 }), 0)).toThrow(/whole cells/);
    expect(() => buildBaseplateManifold(wasm, piece({ rows: 1.5 }), 0)).toThrow(/whole cells/);
    expect(() => buildBaseplateManifold(wasm, piece(), -1)).toThrow(/floor thickness/);
  });
});

describe('baseplate export', () => {
  it('writes a 3MF and an STL that match the mesh, and builds a bed-sized piece', async () => {
    const big = piece({ cols: 6, rows: 3, padLeft: 2, padBack: 18 });
    const mesh = await buildBaseplateMesh(big, 0);
    const tris = mesh.indices.length / 3;
    expect(tris).toBeGreaterThan(0);
    const xml = strFromU8(unzipSync(await exportBaseplate(big, 0, '3mf', 'Baseplate <test>'))['3D/3dmodel.model']!);
    expect([...xml.matchAll(/<triangle /g)].length).toBe(tris);
    expect(xml).toContain('Baseplate &lt;test&gt;');
    const stl = await exportBaseplate(big, 0, 'stl', 'Baseplate');
    expect(stl.length).toBe(84 + 50 * tris);
  });
});
