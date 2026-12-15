import { describe, expect, it } from 'vitest';
import { newBin, newProject } from './defaults';
import { parseProject, serializeProject } from './storage';
import type { Project } from './types';

function sample(): Project {
  const p = newProject();
  p.bins.push(newBin('a', { name: 'Screws', dividersX: [0.5], heightUnits: 4 }), newBin('b', { stackingLip: false }));
  p.placements.push({ id: 'p1', binId: 'a', col: 0, row: 1, rotated: true, zUnits: 0 });
  return p;
}

function mutate(fn: (raw: any) => void): string {
  const raw = JSON.parse(serializeProject(sample()));
  fn(raw);
  return JSON.stringify(raw);
}

describe('storage', () => {
  it('round-trips a project', () => {
    const p = sample();
    expect(parseProject(serializeProject(p))).toEqual(p);
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseProject('{nope')).toThrow(/Not valid JSON/);
  });

  it('rejects an unknown version', () => {
    expect(() => parseProject(mutate((r) => (r.version = 2)))).toThrow(/version is 2/);
  });

  it('says which bin field is wrong', () => {
    expect(() => parseProject(mutate((r) => (r.bins[1].heightUnits = 1)))).toThrow('bins[1].heightUnits must be an integer >= 2');
    expect(() => parseProject(mutate((r) => (r.bins[0].widthUnits = 1.5)))).toThrow('bins[0].widthUnits must be an integer >= 1');
    expect(() => parseProject(mutate((r) => (r.bins[0].wallThickness = 5)))).toThrow(/bins\[0\]\.wallThickness/);
    expect(() => parseProject(mutate((r) => (r.bins[0].color = 'red')))).toThrow(/bins\[0\]\.color/);
    expect(() => parseProject(mutate((r) => (r.bins[0].stackingLip = 'yes')))).toThrow(/bins\[0\]\.stackingLip/);
  });

  it('does not default missing required fields', () => {
    expect(() => parseProject(mutate((r) => delete r.bins[0].name))).toThrow('bins[0].name must be a string');
    expect(() => parseProject(mutate((r) => delete r.space))).toThrow('space must be an object');
    expect(() => parseProject(mutate((r) => delete r.placements))).toThrow('placements must be an array');
  });

  it('checks dividers are ascending fractions inside (0, 1)', () => {
    expect(() => parseProject(mutate((r) => (r.bins[0].dividersX = [0.6, 0.4])))).toThrow(/dividersX\[1\]/);
    expect(() => parseProject(mutate((r) => (r.bins[0].dividersY = [1])))).toThrow(/dividersY\[0\]/);
  });

  it('checks space and placement fields', () => {
    expect(() => parseProject(mutate((r) => (r.space.widthMm = 0)))).toThrow(/space\.widthMm/);
    expect(() => parseProject(mutate((r) => (r.space.alignX = 'left')))).toThrow(/space\.alignX/);
    expect(() => parseProject(mutate((r) => (r.placements[0].zUnits = -1)))).toThrow('placements[0].zUnits must be an integer >= 0');
    expect(() => parseProject(mutate((r) => (r.placements[0].rotated = 1)))).toThrow(/placements\[0\]\.rotated/);
  });

  it('gives a file saved before the baseplate generator the default baseplate', () => {
    expect(parseProject(mutate((r) => delete r.baseplate)).baseplate).toEqual({ bedMm: 256, fillLeftover: true });
  });

  it('checks baseplate fields', () => {
    expect(parseProject(mutate((r) => (r.baseplate = { bedMm: 180, fillLeftover: false }))).baseplate).toEqual({ bedMm: 180, fillLeftover: false });
    expect(() => parseProject(mutate((r) => (r.baseplate.bedMm = 50)))).toThrow(/baseplate\.bedMm/);
    expect(() => parseProject(mutate((r) => (r.baseplate.fillLeftover = 'yes')))).toThrow(/baseplate\.fillLeftover/);
  });

  it('round-trips a scallop and gives a bin without one flat tops', () => {
    const scalloped = mutate((r) => (r.bins[0].dividerScallop = { startDepthRatio: 0.1, middleDepthRatio: 0.5 }));
    expect(parseProject(scalloped).bins[0]!.dividerScallop).toEqual({ startDepthRatio: 0.1, middleDepthRatio: 0.5 });
    expect('dividerScallop' in parseProject(mutate(() => {})).bins[0]!).toBe(false);
  });

  it('checks scallop depths', () => {
    const scallop = (s: unknown) => mutate((r) => (r.bins[0].dividerScallop = s));
    expect(() => parseProject(scallop({ startDepthRatio: -0.1, middleDepthRatio: 0.5 }))).toThrow(/dividerScallop\.startDepthRatio/);
    expect(() => parseProject(scallop({ startDepthRatio: 0.1, middleDepthRatio: 0.95 }))).toThrow(/dividerScallop\.middleDepthRatio/);
    expect(() => parseProject(scallop({ startDepthRatio: 0.5, middleDepthRatio: 0.2 }))).toThrow(/middleDepthRatio must not be less than startDepthRatio/);
    expect(() => parseProject(scallop({ startDepthRatio: 0.1 }))).toThrow(/dividerScallop\.middleDepthRatio/);
    expect(() => parseProject(scallop(5))).toThrow(/dividerScallop must be an object/);
  });

  it('round-trips divider width and corners, and leaves them absent in files that never set them', () => {
    const text = mutate((r) => {
      r.bins[0].dividerThickness = 6.5;
      r.bins[0].compartmentCorners = { wallRadiusRatio: 1, centreRadiusRatio: 0.4 };
    });
    const bin = parseProject(text).bins[0]!;
    expect(bin.dividerThickness).toBe(6.5);
    expect(bin.compartmentCorners).toEqual({ wallRadiusRatio: 1, centreRadiusRatio: 0.4 });
    const old = parseProject(mutate(() => {})).bins[0]!;
    expect('dividerThickness' in old).toBe(false);
    expect('compartmentCorners' in old).toBe(false);
  });

  it('checks divider width and corner ratios', () => {
    const set = (key: string, v: unknown) => mutate((r) => (r.bins[0][key] = v));
    expect(() => parseProject(set('dividerThickness', 0.5))).toThrow(/bins\[0\]\.dividerThickness/);
    expect(() => parseProject(set('dividerThickness', 25))).toThrow(/bins\[0\]\.dividerThickness/);
    expect(() => parseProject(set('compartmentCorners', { wallRadiusRatio: -0.1, centreRadiusRatio: 0 }))).toThrow(/compartmentCorners\.wallRadiusRatio/);
    expect(() => parseProject(set('compartmentCorners', { wallRadiusRatio: 0, centreRadiusRatio: 1.1 }))).toThrow(/compartmentCorners\.centreRadiusRatio/);
    expect(() => parseProject(set('compartmentCorners', { wallRadiusRatio: 0 }))).toThrow(/compartmentCorners\.centreRadiusRatio/);
    expect(() => parseProject(set('compartmentCorners', 'round'))).toThrow(/compartmentCorners must be an object/);
  });

  it('rejects duplicate ids', () => {
    expect(() => parseProject(mutate((r) => (r.bins[1].id = 'a')))).toThrow(/bins\[1\]\.id/);
  });
});
