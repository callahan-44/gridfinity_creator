import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { newBin } from './defaults';
import { buildBinMesh, exportBin3mf, exportBinStl } from './geometry';
import { registerImportedMesh } from './geometry/imported';
import { decodeMesh, encodeMesh, importModelFile, parse3mf, parseStl, suggestBin, wallTurn } from './import';
import { parseProjectFile, serializeProject } from './storage';
import { newProject } from './defaults';
import type { BinSpec, MeshData } from './types';

const reference = (name: string) => new Uint8Array(readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url)));

function bounds(mesh: MeshData) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  mesh.positions.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3]!, v);
    max[i % 3] = Math.max(max[i % 3]!, v);
  });
  return { min, max };
}

describe('suggestBin', () => {
  it('reads a lipped bin from a height of whole units plus the lip', () => {
    expect(suggestBin([83.5, 41.5, 39.4])).toEqual({ widthUnits: 2, depthUnits: 1, heightUnits: 5, stackingLip: true });
  });

  it('rounds a height without a lip up to whole units', () => {
    expect(suggestBin([83.5, 83.5, 34.75])).toEqual({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false });
    expect(suggestBin([125.5, 83.5, 27.75])).toEqual({ widthUnits: 3, depthUnits: 2, heightUnits: 4, stackingLip: false });
  });

  it('treats a full-pitch model as the smaller size and a clearly larger one as the next size', () => {
    expect(suggestBin([84, 42, 21]).widthUnits).toBe(2);
    expect(suggestBin([86, 42, 21]).widthUnits).toBe(3);
    expect(suggestBin([10, 10, 3])).toEqual({ widthUnits: 1, depthUnits: 1, heightUnits: 1, stackingLip: false });
  });
});

describe('STL import', () => {
  it('reads back a bin this app exported, with the same size and triangle count', async () => {
    const spec = newBin('a', { widthUnits: 2, depthUnits: 1, heightUnits: 3 });
    const original = await buildBinMesh(spec);
    const [model] = importModelFile('Two by one.stl', await exportBinStl(spec));
    expect(model!.name).toBe('Two by one');
    expect(model!.mesh.indices.length).toBe(original.indices.length);
    expect(model!.sizeMm[0]).toBeCloseTo(83.5, 3);
    expect(model!.sizeMm[1]).toBeCloseTo(41.5, 3);
    expect(model!.sizeMm[2]).toBeCloseTo(25.4, 3);
    expect(suggestBin(model!.sizeMm)).toEqual({ widthUnits: 2, depthUnits: 1, heightUnits: 3, stackingLip: true });
  });

  it('reads a text STL, merges shared corners, and re-centres it standing on z = 0', () => {
    const text = `solid t
      facet normal 0 0 1
        outer loop
          vertex 10 10 5
          vertex 20 10 5
          vertex 10 30 5
        endloop
      endfacet
      facet normal 0 0 1
        outer loop
          vertex 20 10 5
          vertex 20 30 9
          vertex 10 30 5
        endloop
      endfacet
    endsolid t`;
    const [model] = importModelFile('flat.STL', strToU8(text));
    expect(model!.mesh.positions.length).toBe(4 * 3);
    expect(model!.mesh.indices.length).toBe(2 * 3);
    expect(model!.sizeMm).toEqual([10, 20, 4]);
    const b = bounds(model!.mesh);
    expect(b.min).toEqual([-5, -10, 0]);
    expect(b.max).toEqual([5, 10, 4]);
  });

  it('squares up a bin that was saved turned on the print bed', async () => {
    const spec = newBin('a', { widthUnits: 3, depthUnits: 1, heightUnits: 3 });
    const stl = await exportBinStl(spec);
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    for (const degrees of [45, 30, -17]) {
      const turned = stl.slice();
      const out = new DataView(turned.buffer);
      const cos = Math.cos((degrees * Math.PI) / 180), sin = Math.sin((degrees * Math.PI) / 180);
      for (let t = 0; t < view.getUint32(80, true); t++) {
        for (let k = 0; k < 3; k++) {
          const o = 84 + t * 50 + 12 + k * 12;
          const x = view.getFloat32(o, true), y = view.getFloat32(o + 4, true);
          out.setFloat32(o, x * cos - y * sin + 120, true);
          out.setFloat32(o + 4, x * sin + y * cos + 90, true);
        }
      }
      const [model] = importModelFile('turned.stl', turned);
      // Which of the two sides ends up along X does not matter: the planner can turn a bin.
      const [short, long] = [model!.sizeMm[0], model!.sizeMm[1]].sort((a, b) => a - b);
      expect(short).toBeCloseTo(41.5, 2);
      expect(long).toBeCloseTo(125.5, 2);
      expect(model!.sizeMm[2]).toBeCloseTo(25.4, 3);
    }
  });

  it('leaves a round shape as it is, since it has no walls to square up', () => {
    const lines = ['solid pot'];
    const sides = 48;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * 2 * Math.PI + 0.3, b = ((i + 1) / sides) * 2 * Math.PI + 0.3;
      const [ax, ay, bx, by] = [20 * Math.cos(a), 20 * Math.sin(a), 20 * Math.cos(b), 20 * Math.sin(b)];
      lines.push(`facet\nouter loop\nvertex ${ax} ${ay} 0\nvertex ${bx} ${by} 0\nvertex ${bx} ${by} 10\nendloop\nendfacet`);
      lines.push(`facet\nouter loop\nvertex ${ax} ${ay} 0\nvertex ${bx} ${by} 10\nvertex ${ax} ${ay} 10\nendloop\nendfacet`);
    }
    lines.push('endsolid pot');
    expect(wallTurn(parseStl(strToU8(lines.join('\n'))))).toBe(0);
  });

  it('rejects a file that is not an STL, naming the file', () => {
    expect(() => importModelFile('junk.stl', strToU8('hello there, this is not a model at all'))).toThrow(/junk\.stl.*neither a binary STL/);
    expect(() => importModelFile('empty.stl', new Uint8Array(84))).toThrow(/no triangles/);
  });

  it('refuses a flat shape, which could not be saved and reopened', () => {
    const flat = 'solid f\n facet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 5 0 0\n vertex 0 5 0\n endloop\n endfacet\nendsolid f';
    expect(() => importModelFile('flat.stl', strToU8(flat))).toThrow(/flat\.stl.*is flat/);
  });

  it('rejects other file types', () => {
    expect(() => importModelFile('bin.obj', new Uint8Array(10))).toThrow(/Only \.stl and \.3mf/);
  });
});

describe('3MF import', () => {
  it('reads back a bin this app exported', async () => {
    const spec = newBin('a', { widthUnits: 1, depthUnits: 2, heightUnits: 4, stackingLip: false });
    const original = await buildBinMesh(spec);
    const models = importModelFile('one by two.3mf', await exportBin3mf(spec));
    expect(models).toHaveLength(1);
    expect(models[0]!.mesh.indices.length).toBe(original.indices.length);
    expect(models[0]!.sizeMm[0]).toBeCloseTo(41.5, 3);
    expect(models[0]!.sizeMm[1]).toBeCloseTo(83.5, 3);
    expect(models[0]!.sizeMm[2]).toBeCloseTo(28, 3);
  });

  it('reads the reference 2x2 box saved by Bambu Studio, which keeps its mesh in a separate part', () => {
    const models = importModelFile('box.3mf', reference('box-2x2.3mf'));
    expect(models).toHaveLength(1);
    const [sx, sy, sz] = models[0]!.sizeMm;
    expect(sx).toBeCloseTo(83.5, 2);
    expect(sy).toBeCloseTo(83.5, 2);
    expect(sz).toBeCloseTo(34.75, 2);
    expect(models[0]!.mesh.indices.length / 3).toBe(2324);
    expect(bounds(models[0]!.mesh).min[2]).toBeCloseTo(0, 5);
    expect(suggestBin(models[0]!.sizeMm)).toEqual({ widthUnits: 2, depthUnits: 2, heightUnits: 5, stackingLip: false });
  });

  it('imports each different object once from a project with many copies', () => {
    const models = importModelFile('plates.3mf', reference('plates.3mf'));
    // Eight baseplate tiles, a sheet of connectors, a 3x2 box and the 2x2 box. The file holds three
    // 3x2 boxes (one turned a quarter turn) and four 2x2 boxes; each kind is imported once.
    expect(models).toHaveLength(11);
    expect(models.map((m) => m.name)).toContain('plates 11');
    const sizes = models.map((m) => m.sizeMm.map((v) => Math.round(v * 100) / 100).join(' x '));
    expect(sizes).toContain('125.5 x 83.5 x 27.75');
    expect(sizes.filter((s) => s === '83.5 x 83.5 x 34.75')).toHaveLength(1);
  });

  it('applies the unit and the transforms of the build item and component', () => {
    const model = `<?xml version="1.0"?>
      <model unit="centimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
        <resources>
          <object id="1" type="model"><mesh>
            <vertices><vertex x="0" y="0" z="0"/><vertex x="2" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="3"/></vertices>
            <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/></triangles>
          </mesh></object>
          <object id="2" type="model"><components><component objectid="1" transform="0 1 0 -1 0 0 0 0 1 5 5 5"/></components></object>
        </resources>
        <build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></build>
      </model>`;
    const zip = zipSync({ '3D/3dmodel.model': strToU8(model) });
    const [mesh] = parse3mf(zip);
    const b = bounds(mesh!);
    // Turned a quarter turn about Z (X becomes Y), moved, then scaled from centimetres.
    expect(b.max[0]! - b.min[0]!).toBeCloseTo(10);
    expect(b.max[1]! - b.min[1]!).toBeCloseTo(20);
    expect(b.max[2]! - b.min[2]!).toBeCloseTo(30);
    expect(b.min[0]).toBeCloseTo((5 - 1 + 100) * 10);
  });

  it('leaves out hidden items, support objects and slicer modifier parts', () => {
    const tetra = (dx: number, size: number) => `<mesh>
      <vertices><vertex x="${dx}" y="0" z="0"/><vertex x="${dx + size}" y="0" z="0"/><vertex x="${dx}" y="${size}" z="0"/><vertex x="${dx}" y="0" z="${size}"/></vertices>
      <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/></triangles>
    </mesh>`;
    const model = `<model unit="millimeter"><resources>
        <object id="1" type="model">${tetra(0, 10)}</object>
        <object id="2" type="model">${tetra(0, 500)}</object>
        <object id="3" type="support">${tetra(0, 300)}</object>
        <object id="4" type="model">${tetra(0, 200)}</object>
        <object id="5" type="model"><components><component objectid="1"/><component objectid="2"/><component objectid="3"/></components></object>
      </resources>
      <build><item objectid="5"/><item objectid="4" printable="0"/></build></model>`;
    const settings = `<config><object id="5"><part id="1" subtype="normal_part"></part><part id="2" subtype="negative_part"></part></object></config>`;
    const models = importModelFile('mixed.3mf', zipSync({ '3D/3dmodel.model': strToU8(model), 'Metadata/model_settings.config': strToU8(settings) }));
    expect(models).toHaveLength(1);
    expect(models[0]!.sizeMm).toEqual([10, 10, 10]);
  });

  it('applies an outer turn after the inner move when objects are nested', () => {
    const model = `<model unit="millimeter"><resources>
        <object id="1" type="model"><mesh>
          <vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="1"/></vertices>
          <triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/></triangles>
        </mesh></object>
        <object id="2" type="model"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></components></object>
      </resources>
      <build><item objectid="2" transform="0 1 0 -1 0 0 0 0 1 0 0 0"/></build></model>`;
    const [mesh] = parse3mf(zipSync({ '3D/3dmodel.model': strToU8(model) }));
    const b = bounds(mesh!);
    // Moved 10 along X first, then turned a quarter turn, so it ends up 10 along Y.
    expect(b.min[1]).toBeCloseTo(10);
    expect(b.max[1]).toBeCloseTo(11);
    expect(b.min[0]).toBeCloseTo(-1);
  });

  it('explains what is wrong with a broken 3MF', () => {
    expect(() => importModelFile('bad.3mf', strToU8('not a zip'))).toThrow(/bad\.3mf.*could not be unzipped/);
    expect(() => importModelFile('empty.3mf', zipSync({ 'readme.txt': strToU8('x') }))).toThrow(/3D\/3dmodel\.model.*not in the archive/);
    const noBuild = zipSync({ '3D/3dmodel.model': strToU8('<model unit="millimeter"><resources/><build/></model>') });
    expect(() => importModelFile('nobuild.3mf', noBuild)).toThrow(/nothing printable on its build plate/);
  });
});

describe('imported designs in the rest of the app', () => {
  const mesh: MeshData = {
    positions: new Float32Array([-20, -20, 0, 20, -20, 0, 0, 20, 0, 0, 0, 14]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
  };
  const design: BinSpec = newBin('imp', { name: 'Odd tray', widthUnits: 1, depthUnits: 1, heightUnits: 1, stackingLip: false, imported: { meshId: 'mesh-1', fileName: 'tray.stl', sizeMm: [40, 40, 14] } });

  it('uses the registered triangles as the design\'s mesh, and can export them again', async () => {
    registerImportedMesh('mesh-1', mesh);
    expect(await buildBinMesh(design)).toBe(mesh);
    expect((await exportBinStl(design)).byteLength).toBe(84 + 50 * 4);
  });

  it('says which model is missing when its triangles are not available', async () => {
    const lost = { ...design, imported: { ...design.imported!, meshId: 'never-stored' } };
    await expect(buildBinMesh(lost)).rejects.toThrow(/Odd tray.*tray\.stl.*Import tray\.stl again to restore it/);
  });

  it('round-trips a mesh through text exactly', () => {
    const back = decodeMesh(encodeMesh(mesh), 'meshes["x"]');
    expect([...back.positions]).toEqual([...mesh.positions]);
    expect([...back.indices]).toEqual([...mesh.indices]);
  });

  it('saves and reopens a project with an imported design and its mesh', () => {
    const project = { ...newProject(), bins: [design] };
    const { project: reopened, meshes } = parseProjectFile(serializeProject(project, new Map([['mesh-1', mesh]])));
    expect(reopened.bins[0]).toEqual(design);
    expect([...meshes.get('mesh-1')!.indices]).toEqual([...mesh.indices]);
  });

  it('keeps the autosave text free of mesh data', () => {
    const text = serializeProject({ ...newProject(), bins: [design] });
    expect(text).not.toContain('"meshes"');
    expect(parseProjectFile(text).meshes.size).toBe(0);
  });

  it('rejects a project file whose mesh points at vertices that do not exist', () => {
    const broken = { positions: mesh.positions, indices: new Uint32Array([0, 1, 9]) };
    const text = serializeProject({ ...newProject(), bins: [design] }, new Map([['mesh-1', broken]]));
    expect(() => parseProjectFile(text)).toThrow(/meshes\["mesh-1"\]\.indices points at a vertex that does not exist/);
  });

  it('still requires 2U for a generated bin but allows 1U for an imported one', () => {
    const generated = { ...design, imported: undefined };
    const text = JSON.stringify({ ...newProject(), bins: [generated] });
    expect(() => parseProjectFile(text)).toThrow(/bins\[0\]\.heightUnits must be an integer >= 2/);
  });
});
