import type { Document, WebIO } from '@gltf-transform/core';
import {
  applyUniformScale,
  renameAssetForLod,
  sanitizeFileStem,
  stripDracoExtension,
} from '@/pipeline/exporters/engineTransforms';
import type { PreparedEngineExport } from '@/pipeline/exporters/godot';
import { extractEngineTextures } from '@/pipeline/exporters/textureExtractor';
import type { ExportedTextureRecord, ExportOptions } from '@/types/scene';

export async function prepareUnrealExport(
  doc: Document,
  io: WebIO,
  options: ExportOptions,
  lodDocs: { level: number; doc: Document }[],
  onProgress?: (stage: string, percent: number) => void,
): Promise<PreparedEngineExport> {
  const stem = sanitizeFileStem(options.assetName);
  const transformationsApplied: string[] = [
    'Preparado para Unreal Engine 5 Interchange Framework (conversión automática a +Z Up / +X Forward)',
  ];

  const stripped = stripDracoExtension(doc);
  if (stripped) {
    transformationsApplied.push('Compresión Draco removida para máxima compatibilidad con Interchange');
  } else {
    transformationsApplied.push('Sin Draco para importación directa en UE5');
  }

  if (options.bakeUnrealScaleCm) {
    applyUniformScale(doc, 100);
    transformationsApplied.push('Escala horneada ×100 (1 unidad = 1 cm) en nodos raíz');
  } else {
    transformationsApplied.push(
      'Escala en metros (UE5 Interchange convierte automáticamente 1m → 100cm al importar GLB)',
    );
  }

  const secondaryLods = lodDocs.filter((lod) => lod.level > 0);
  if (options.includeLods && secondaryLods.length > 0) {
    renameAssetForLod(doc, stem, 0);
  }

  onProgress?.('Serializando .glb para Unreal Engine 5...', 30);
  const mainGlbBytes = await io.writeBinary(doc);
  const extraFiles = new Map<string, Uint8Array>();

  if (options.packageMode === 'zip' && options.includeLods && secondaryLods.length > 0) {
    for (const lod of secondaryLods) {
      stripDracoExtension(lod.doc);
      if (options.bakeUnrealScaleCm) {
        applyUniformScale(lod.doc, 100);
      }
      renameAssetForLod(lod.doc, stem, lod.level);
      const bytes = await io.writeBinary(lod.doc);
      extraFiles.set(`lods/${stem}_LOD${lod.level}.glb`, bytes);
    }
    transformationsApplied.push(
      `LOD0 en el .glb principal + archivos secundarios en lods/ (_LOD1.._LOD${secondaryLods[secondaryLods.length - 1].level})`,
    );
  }

  let textures: ExportedTextureRecord[] = [];
  if (options.packageMode === 'zip' && options.extractEngineTextures) {
    const extracted = await extractEngineTextures(doc, 'unreal-5', onProgress);
    textures = extracted.map((item) => {
      extraFiles.set(item.record.filePath, item.bytes);
      return item.record;
    });
    if (textures.length > 0) {
      transformationsApplied.push(
        `Extraídas ${textures.length} texturas (Normal DirectX -Y invertido + ORM con sRGB=False)`,
      );
    }
  }

  return {
    mainGlbBytes,
    extraFiles,
    textures,
    transformationsApplied,
  };
}
