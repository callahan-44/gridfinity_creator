import { describe, expect, it } from 'vitest';
import { newBin } from '../core/defaults';
import { geometryKey } from './meshcache';

// The planner reuses one mesh per distinct key, so a field that changes the shape must change the key.
describe('geometryKey', () => {
  const flat = newBin('a', { dividersX: [0.5] });

  it('changes when only the scallop changes', () => {
    const scalloped = { ...flat, dividerScallop: { startDepthRatio: 0.1, middleDepthRatio: 0.4 } };
    const deeper = { ...flat, dividerScallop: { startDepthRatio: 0.1, middleDepthRatio: 0.5 } };
    expect(new Set([geometryKey(flat), geometryKey(scalloped), geometryKey(deeper)]).size).toBe(3);
  });

  it('changes when only the divider width or the corners change', () => {
    const wide = { ...flat, dividerThickness: 6 };
    const curved = { ...wide, compartmentCorners: { wallRadiusRatio: 1, centreRadiusRatio: 1 } };
    const oblong = { ...wide, compartmentCorners: { wallRadiusRatio: 1, centreRadiusRatio: 0 } };
    expect(new Set([flat, wide, curved, oblong].map(geometryKey)).size).toBe(4);
  });

  it('ignores name and colour', () => {
    expect(geometryKey({ ...flat, name: 'Other', color: '#000000' })).toBe(geometryKey(flat));
  });
});
