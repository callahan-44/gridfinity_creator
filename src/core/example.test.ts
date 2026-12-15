import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validate } from './layout';
import { parseProject } from './storage';

// The example is what a fresh clone is tried out with, so it has to stay loadable and buildable.
describe('examples/simple-test.json', () => {
  const project = parseProject(readFileSync(new URL('../../examples/simple-test.json', import.meta.url), 'utf8'));

  it('opens with every design placed', () => {
    for (const bin of project.bins) expect(project.placements.some((p) => p.binId === bin.id), bin.name).toBe(true);
  });

  it('has no layout issues', () => {
    expect(validate(project)).toEqual([]);
  });
});
