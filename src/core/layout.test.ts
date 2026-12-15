import { describe, expect, it } from 'vitest';
import { newBin, newProject, VANITY_SPACE } from './defaults';
import { cellAtPoint, dropAt, interiorSize, maxStackUnits, placementsAbove, placementsLostWithBin, printList, spaceGrid, topHeightMm, validate } from './layout';
import type { Placement, Project } from './types';

const lipped = newBin('lip22', { name: 'Lipped 2x2', widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: true });
const plain = newBin('plain22', { name: 'Plain 2x2', widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false });
const small = newBin('lip11', { name: 'Lipped 1x1', widthUnits: 1, depthUnits: 1, heightUnits: 5, stackingLip: true });
const long = newBin('lip31', { name: 'Lipped 3x1', widthUnits: 3, depthUnits: 1, heightUnits: 3, stackingLip: true });

function place(id: string, binId: string, col: number, row: number, zUnits = 0, rotated = false): Placement {
  return { id, binId, col, row, zUnits, rotated };
}

function project(placements: Placement[]): Project {
  return { ...newProject(), bins: [lipped, plain, small, long], placements };
}

describe('divider width in the inside sizes', () => {
  it('measures compartments between dividers of their own thickness, and falls back to the wall', () => {
    const bin = newBin('a', { widthUnits: 2, depthUnits: 1, dividersX: [0.5] });
    expect(interiorSize(bin).columns).toEqual([[0, 40.55 - 0.6], [40.55 + 0.6, 81.1]]);
    const wide = interiorSize({ ...bin, dividerThickness: 6 });
    expect(wide.columns[0]![1]).toBeCloseTo(40.55 - 3, 9);
    expect(wide.columns[1]![0]).toBeCloseTo(40.55 + 3, 9);
  });

  it('reports the widest tube each compartment takes, less the lip overhang on sides that touch a wall', () => {
    const round = { widthUnits: 1, depthUnits: 1, heightUnits: 3, dividersX: [0.5], dividersY: [0.5], dividerThickness: 5 };
    const open = interiorSize(newBin('a', { ...round, stackingLip: false })).holes;
    expect(open).toHaveLength(4);
    for (const h of open) expect(h).toEqual({ width: expect.closeTo(17.05, 9), depth: expect.closeTo(17.05, 9), fitsTube: expect.closeTo(17.05, 9) });
    // The lip is 2.6 mm thick at its base against a 1.2 mm wall: it overhangs by 1.4 mm.
    for (const h of interiorSize(newBin('a', { ...round, stackingLip: true })).holes) expect(h.fitsTube).toBeCloseTo(17.05 - 1.4, 9);
  });

  it('gives a bin without dividers one hole the size of its inside', () => {
    const holes = interiorSize(newBin('a', { widthUnits: 2, depthUnits: 1, stackingLip: false })).holes;
    expect(holes).toHaveLength(1);
    expect(holes[0]!.width).toBeCloseTo(81.1, 9);
    expect(holes[0]!.fitsTube).toBeCloseTo(39.1, 9);
  });
});

describe('spaceGrid', () => {
  it('fits an 18 x 6 grid in the vanity with the spare depth at the back', () => {
    const g = spaceGrid(VANITY_SPACE);
    expect(g.cols).toBe(18);
    expect(g.rows).toBe(6);
    expect(g.slackX).toBeCloseTo(4);
    expect(g.slackY).toBeCloseTo(18);
    expect(g.offsetX).toBeCloseTo(2);
    expect(g.offsetY).toBe(0);
  });

  it('puts the grid at the far side when aligned to the end', () => {
    const g = spaceGrid({ ...VANITY_SPACE, alignY: 'end' });
    expect(g.offsetY).toBeCloseTo(18);
  });
});

describe('cellAtPoint', () => {
  it('maps millimetres in the vanity to cells, allowing for the 2 mm side margin', () => {
    const g = spaceGrid(VANITY_SPACE);
    expect(cellAtPoint(g, 2.5, 0.5)).toEqual({ col: 0, row: 0 });
    expect(cellAtPoint(g, 2 + 42 * 3 + 1, 42 * 5 + 41)).toEqual({ col: 3, row: 5 });
    expect(cellAtPoint(g, 1, 42 * 6 + 5)).toEqual({ col: -1, row: 6 });
  });
});

describe('height budget', () => {
  it('allows 21U under a lipped top bin and 22U under a plain one in the vanity', () => {
    expect(maxStackUnits(VANITY_SPACE, true)).toBe(21);
    expect(maxStackUnits(VANITY_SPACE, false)).toBe(22);
  });

  it('adds seat height, body and lip', () => {
    expect(topHeightMm(VANITY_SPACE, lipped, 0)).toBeCloseTo(3.5 + 35 + 4.4);
    expect(topHeightMm(VANITY_SPACE, plain, 5)).toBeCloseTo(3.5 + 70);
  });
});

describe('validate', () => {
  it('accepts bins side by side and a bin stacked on a matching lipped bin', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 2, 0), place('c', 'plain22', 0, 0, 5)]);
    expect(validate(p)).toEqual([]);
  });

  it('accepts a 2x2 resting on four lipped 1x1 bins', () => {
    const p = project([
      place('a', 'lip11', 0, 0),
      place('b', 'lip11', 1, 0),
      place('c', 'lip11', 0, 1),
      place('d', 'lip11', 1, 1),
      place('top', 'lip22', 0, 0, 5),
    ]);
    expect(validate(p)).toEqual([]);
  });

  it('reports overlap on the same level', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 1, 1)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['overlap']);
  });

  it('reports a bin outside the grid', () => {
    const p = project([place('a', 'lip22', 17, 0)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['out-of-bounds']);
  });

  it('uses the rotated footprint for bounds', () => {
    expect(validate(project([place('a', 'lip31', 0, 5)]))).toEqual([]);
    expect(validate(project([place('a', 'lip31', 0, 5, 0, true)])).map((i) => i.kind)).toEqual(['out-of-bounds']);
  });

  it('rejects stacking on a bin without a lip', () => {
    const p = project([place('a', 'plain22', 0, 0), place('b', 'lip22', 0, 0, 5)]);
    const issues = validate(p);
    expect(issues.map((i) => i.kind)).toEqual(['unsupported']);
    expect(issues[0]!.message).toContain('no stacking lip');
  });

  it('rejects a small bin on part of a larger bin', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip11', 0, 0, 5)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['unsupported']);
  });

  it('rejects a bin that overhangs the bins below', () => {
    const p = project([place('a', 'lip11', 0, 0), place('b', 'lip22', 0, 0, 5)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['unsupported']);
  });

  it('rejects a bin floating at the wrong height', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 0, 0, 6)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['unsupported']);
  });

  it('reports a stack that exceeds the space height', () => {
    const tall = newBin('tall', { name: 'Tall', heightUnits: 22, stackingLip: true });
    const p = { ...project([place('a', 'tall', 0, 0)]), bins: [tall] };
    expect(validate(p).map((i) => i.kind)).toEqual(['too-tall']);
  });

  it('reports a placement whose bin design was deleted', () => {
    const p = project([place('a', 'gone', 0, 0)]);
    expect(validate(p).map((i) => i.kind)).toEqual(['missing-bin']);
  });
});

describe('dropAt', () => {
  it('lands on the baseplate in an empty cell', () => {
    expect(dropAt(project([]), lipped, { col: 3, row: 2, rotated: false })).toEqual({ zUnits: 0, problem: null });
  });

  it('lands on top of a matching lipped bin', () => {
    const p = project([place('a', 'lip22', 0, 0)]);
    expect(dropAt(p, plain, { col: 0, row: 0, rotated: false })).toEqual({ zUnits: 5, problem: null });
  });

  it('refuses a partial overlap with the bin below', () => {
    const p = project([place('a', 'lip22', 0, 0)]);
    const r = dropAt(p, lipped, { col: 1, row: 0, rotated: false });
    expect(r.zUnits).toBe(5);
    expect(r.problem).not.toBeNull();
  });

  it('refuses a drop that would exceed the height', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 0, 0, 5), place('c', 'lip22', 0, 0, 10), place('d', 'lip22', 0, 0, 15)]);
    const r = dropAt(p, lipped, { col: 0, row: 0, rotated: false });
    expect(r.zUnits).toBe(20);
    expect(r.problem).toContain('Too tall');
  });

  it('ignores the moved bin itself', () => {
    const p = project([place('a', 'lip22', 0, 0)]);
    expect(dropAt(p, lipped, { col: 1, row: 0, rotated: false }, 'a')).toEqual({ zUnits: 0, problem: null });
  });
});

describe('placementsAbove', () => {
  it('finds everything resting on a bin, through intermediate bins', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 0, 0, 5), place('c', 'plain22', 0, 0, 10), place('d', 'lip22', 4, 0)]);
    expect(placementsAbove(p, 'a').map((x) => x.id).sort()).toEqual(['b', 'c']);
    expect(placementsAbove(p, 'd')).toEqual([]);
  });
});

describe('placementsLostWithBin', () => {
  it('includes bins of other designs stacked on the deleted design', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'plain22', 0, 0, 5), place('c', 'plain22', 4, 0), place('d', 'lip11', 8, 0)]);
    expect([...placementsLostWithBin(p, 'lip22')].sort()).toEqual(['a', 'b']);
    expect([...placementsLostWithBin(p, 'lip11')]).toEqual(['d']);
  });
});

describe('printList', () => {
  it('counts placements per design and leaves out unused designs', () => {
    const p = project([place('a', 'lip22', 0, 0), place('b', 'lip22', 2, 0), place('c', 'lip11', 4, 0)]);
    expect(printList(p).map((e) => [e.bin.id, e.count])).toEqual([
      ['lip22', 2],
      ['lip11', 1],
    ]);
  });
});

describe('interiorSize', () => {
  it('gives the room inside a lipped bin, with the narrower opening under the lip', () => {
    const size = interiorSize(newBin('a', { widthUnits: 2, depthUnits: 1, heightUnits: 3, wallThickness: 1.2 }));
    expect(size.width).toBeCloseTo(81.1);
    expect(size.depth).toBeCloseTo(39.1);
    expect(size.openingWidth).toBeCloseTo(78.3);
    expect(size.openingDepth).toBeCloseTo(36.3);
    expect(size.heightToTop).toBeCloseTo(18.4);
    expect(size.heightIfStacked).toBeCloseTo(14);
  });

  it('gives the clear span of each compartment, taking the divider thickness off', () => {
    const plain = interiorSize(newBin('a', { widthUnits: 2, depthUnits: 1, wallThickness: 1.2 }));
    expect(plain.columns).toEqual([[0, plain.width]]);
    expect(plain.rows).toEqual([[0, plain.depth]]);

    const split = interiorSize(newBin('a', { widthUnits: 2, depthUnits: 1, wallThickness: 1.2, dividersX: [0.5], dividersY: [0.25, 0.75] }));
    // 81.1 mm inside, one 1.2 mm divider in the middle: two compartments of 39.95 mm.
    expect(split.columns).toHaveLength(2);
    expect(split.columns[0]![1] - split.columns[0]![0]).toBeCloseTo(39.95);
    expect(split.columns[1]![1] - split.columns[1]![0]).toBeCloseTo(39.95);
    // 39.1 mm inside split at a quarter and three quarters.
    expect(split.rows.map(([s, e]) => e - s).map((v) => Number(v.toFixed(3)))).toEqual([9.175, 18.35, 9.175]);
    const used = split.rows.reduce((sum, [s, e]) => sum + e - s, 0) + 2 * 1.2;
    expect(used).toBeCloseTo(split.depth);
  });

  it('has a full-width opening and no stacked height without a lip', () => {
    const size = interiorSize(newBin('a', { widthUnits: 1, depthUnits: 1, heightUnits: 2, stackingLip: false, wallThickness: 2 }));
    expect(size.openingWidth).toBeCloseTo(size.width);
    expect(size.width).toBeCloseTo(37.5);
    expect(size.heightToTop).toBeCloseTo(7);
    expect(size.heightIfStacked).toBeUndefined();
  });
});
