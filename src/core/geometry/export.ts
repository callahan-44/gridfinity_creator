import { strToU8, zipSync } from 'fflate';
import type { MeshData } from '../types';

/** Shortest decimal that round-trips the float32 coordinate closely enough for printing (0.1 um). */
function num(v: number): string {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? '0' : String(r);
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

/**
 * A minimal 3MF core-spec package with one object and one build item. Slicers
 * (Bambu Studio, OrcaSlicer, PrusaSlicer) accept this without their own
 * metadata parts.
 */
export function meshTo3mf(mesh: MeshData, name: string): Uint8Array {
  const { positions, indices } = mesh;
  const parts: string[] = [];
  parts.push(
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    ` <metadata name="Title">${escapeXml(name)}</metadata>\n`,
    ' <metadata name="Application">Gridfinity planner</metadata>\n',
    ' <resources>\n',
    `  <object id="1" type="model" name="${escapeXml(name)}">\n`,
    '   <mesh>\n',
    '    <vertices>\n',
  );
  for (let i = 0; i < positions.length; i += 3) {
    parts.push(`     <vertex x="${num(positions[i]!)}" y="${num(positions[i + 1]!)}" z="${num(positions[i + 2]!)}"/>\n`);
  }
  parts.push('    </vertices>\n', '    <triangles>\n');
  for (let i = 0; i < indices.length; i += 3) {
    parts.push(`     <triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>\n`);
  }
  parts.push(
    '    </triangles>\n',
    '   </mesh>\n',
    '  </object>\n',
    ' </resources>\n',
    ' <build>\n',
    '  <item objectid="1"/>\n',
    ' </build>\n',
    '</model>\n',
  );

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
    ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
    ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
    '</Types>\n';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
    ' <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n' +
    '</Relationships>\n';

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(parts.join('')),
  });
}

/** Binary STL: 80-byte header, triangle count, then 50 bytes per triangle. */
export function meshToStl(mesh: MeshData, name: string): Uint8Array {
  const { positions: p, indices } = mesh;
  const triCount = indices.length / 3;
  const out = new Uint8Array(84 + 50 * triCount);
  const header = strToU8(`Gridfinity bin ${name}`.slice(0, 80));
  out.set(header.subarray(0, 80));
  const dv = new DataView(out.buffer);
  dv.setUint32(80, triCount, true);
  let o = 84;
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3]! * 3;
    const b = indices[t * 3 + 1]! * 3;
    const c = indices[t * 3 + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const v of [nx, ny, nz]) { dv.setFloat32(o, v, true); o += 4; }
    for (const i of [a, b, c]) {
      dv.setFloat32(o, p[i]!, true);
      dv.setFloat32(o + 4, p[i + 1]!, true);
      dv.setFloat32(o + 8, p[i + 2]!, true);
      o += 12;
    }
    o += 2; // attribute byte count, left 0
  }
  return out;
}
