import { describe, expect, it } from 'vitest';
import { compartmentRects } from './compartments';
import { newBin } from './defaults';
import { interiorSize } from './layout';
import { roundHolePreset, type RoundHoles } from './presets';

const preset = (r: ReturnType<typeof roundHolePreset>): RoundHoles => {
  if ('error' in r) throw new Error(r.error);
  return r;
};

describe('roundHolePreset', () => {
  it('fits a 20 mm tube in a 2x2 bin as a 3 x 3 grid of 20.5 mm round holes', () => {
    const bin = newBin('a', { widthUnits: 2, depthUnits: 2, stackingLip: false });
    const p = preset(roundHolePreset(bin, 20, 0.5));
    expect(p.dividerThickness).toBeCloseTo(9.8, 9);
    expect(p.dividersX).toHaveLength(2);
    expect(p.dividersY).toHaveLength(2);
    expect(p.compartmentCorners).toEqual({ wallRadiusRatio: 1, centreRadiusRatio: 1 });
    const rects = compartmentRects({ ...bin, ...p });
    expect(rects).toHaveLength(9);
    for (const r of rects) {
      expect(r.x1 - r.x0).toBeCloseTo(20.5, 6);
      expect(r.y1 - r.y0).toBeCloseTo(20.5, 6);
    }
  });

  it('leaves the other direction undivided and the holes long when only one direction has room', () => {
    const bin = newBin('a', { widthUnits: 3, depthUnits: 1, stackingLip: false });
    const p = preset(roundHolePreset(bin, 20, 0.5));
    expect(p.dividersX).toHaveLength(4);
    expect(p.dividersY).toEqual([]);
    expect(p.holeWidth).toBeCloseTo(20.5, 6);
    expect(p.holeDepth).toBeCloseTo(39.1, 6);
    expect(p.dividerThickness).toBeCloseTo(5.15, 6);
  });

  it('uses the tighter direction for the thickness, so its holes are exact and the other direction a little bigger', () => {
    const p = preset(roundHolePreset(newBin('a', { widthUnits: 2, depthUnits: 3, stackingLip: false }), 20, 0.5));
    const w = 2 * 42 - 0.5 - 2.4;
    expect(p.holeWidth).toBeGreaterThanOrEqual(20.5 - 1e-9);
    expect(Math.min(p.holeWidth, p.holeDepth)).toBeCloseTo(20.5, 6);
    expect(p.dividerThickness).toBeLessThanOrEqual((w - 3 * 20.5) / 2 + 1e-9);
  });

  it('keeps every divider position strictly inside the bin and in order', () => {
    for (const [w, d, tube] of [[2, 2, 20], [4, 3, 12], [6, 2, 25], [3, 3, 8]] as const) {
      const p = preset(roundHolePreset(newBin('a', { widthUnits: w, depthUnits: d }), tube, 0.4));
      for (const list of [p.dividersX, p.dividersY]) {
        list.forEach((f, i) => {
          expect(f).toBeGreaterThan(i === 0 ? 0 : list[i - 1]!);
          expect(f).toBeLessThan(1);
        });
      }
      expect(p.dividerThickness).toBeGreaterThanOrEqual(0.8);
      expect(p.dividerThickness).toBeLessThanOrEqual(20);
    }
  });

  it('sizes the holes so the tube still passes under a stacking lip', () => {
    const bin = newBin('a', { widthUnits: 2, depthUnits: 2, stackingLip: true });
    const p = preset(roundHolePreset(bin, 20, 0.5));
    for (const h of interiorSize({ ...bin, ...p }).holes) expect(h.fitsTube).toBeGreaterThanOrEqual(20.5 - 1e-9);
  });

  it('refuses when the tube fits in one direction but not the other', () => {
    expect(roundHolePreset(newBin('a', { widthUnits: 1, depthUnits: 4, stackingLip: false }), 40, 0.5)).toEqual({ error: 'The tube is too wide for this bin.' });
  });

  it('explains when the tube is too wide or only one fits', () => {
    const one = newBin('a', { widthUnits: 1, depthUnits: 1 });
    expect(roundHolePreset(one, 45, 0.5)).toEqual({ error: 'The tube is too wide for this bin.' });
    expect(roundHolePreset(one, 30, 0.5)).toEqual({ error: 'Only one tube fits across this bin each way; make the bin bigger to divide it.' });
    expect(roundHolePreset(one, 0, 0.5)).toHaveProperty('error');
    expect(roundHolePreset(one, 10, -1)).toHaveProperty('error');
  });
});
