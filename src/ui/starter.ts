import { newBin, newProject } from '../core/defaults';
import type { Project } from '../core/types';

/** A fresh project with a few designs so the app is not empty on first run. */
export function starterProject(): Project {
  const p = newProject();
  p.bins.push(
    newBin(crypto.randomUUID(), { name: 'Small', widthUnits: 1, depthUnits: 1, heightUnits: 3, color: '#4f9d69' }),
    newBin(crypto.randomUUID(), { name: 'Medium', widthUnits: 2, depthUnits: 2, heightUnits: 5, color: '#3f7fbf' }),
    newBin(crypto.randomUUID(), { name: 'Tray', widthUnits: 3, depthUnits: 2, heightUnits: 4, dividersX: [1 / 3, 2 / 3], color: '#c9803a' }),
  );
  return p;
}
