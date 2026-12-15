import { pieceLabel, type BaseplatePiece } from '../core/baseplate';
import { exportBaseplate, exportBin3mf, exportBinStl } from '../core/geometry';
import type { BinSpec } from '../core/types';
import { downloadBlob, sanitizeFilename } from './dom';
import { toast } from './feedback';

export function binFileStem(bin: BinSpec): string {
  return `${sanitizeFilename(bin.name)}_${bin.widthUnits}x${bin.depthUnits}x${bin.heightUnits}U`;
}

/** Exports and downloads one baseplate piece; failures are shown, never swallowed. */
export async function exportBaseplatePiece(piece: BaseplatePiece, floorMm: number, kind: '3mf' | 'stl'): Promise<void> {
  const pads = [['L', piece.padLeft], ['R', piece.padRight], ['F', piece.padFront], ['B', piece.padBack]] as const;
  const stem = sanitizeFilename(`Baseplate_${piece.cols}x${piece.rows}${pads.filter(([, mm]) => mm > 0).map(([side, mm]) => `_${side}${mm}`).join('')}`);
  try {
    const bytes = await exportBaseplate(piece, floorMm, kind, `Baseplate ${pieceLabel(piece)}`);
    downloadBlob(bytes as BlobPart, `${stem}.${kind}`, kind === '3mf' ? 'model/3mf' : 'model/stl');
    toast(`Exported ${stem}.${kind}`);
  } catch (e) {
    console.error(`Export ${kind} failed for baseplate piece ${pieceLabel(piece)}`, e);
    toast(`Could not export ${kind.toUpperCase()} for the baseplate piece (${pieceLabel(piece)}): ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

/** Exports and downloads a bin; failures are shown, never swallowed. */
export async function exportBin(bin: BinSpec, kind: '3mf' | 'stl'): Promise<void> {
  try {
    const bytes = kind === '3mf' ? await exportBin3mf(bin) : await exportBinStl(bin);
    downloadBlob(bytes as BlobPart, `${binFileStem(bin)}.${kind}`, kind === '3mf' ? 'model/3mf' : 'model/stl');
    toast(`Exported ${binFileStem(bin)}.${kind}`);
  } catch (e) {
    console.error(`Export ${kind} failed for "${bin.name}"`, e);
    toast(`Could not export ${kind.toUpperCase()} for "${bin.name}": ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}
