import type { Document, WebIO } from '@gltf-transform/core';
import {
  renameAssetForLod,
  sanitizeFileStem,
  stripDracoExtension,
} from '@/pipeline/exporters/engineTransforms';
import type { PreparedEngineExport } from '@/pipeline/exporters/godot';
import { extractEngineTextures } from '@/pipeline/exporters/textureExtractor';
import type { ExportedTextureRecord, ExportOptions } from '@/types/scene';

export async function prepareUnityExport(
  doc: Document,
  io: WebIO,
  options: ExportOptions,
  lodDocs: { level: number; doc: Document }[],
  onProgress?: (stage: string, percent: number) => void,
): Promise<PreparedEngineExport> {
  const isHdrp = options.target === 'unity-hdrp';
  const stem = sanitizeFileStem(options.assetName);

  const transformationsApplied: string[] = [
    'Escala métrica 1u = 1m y Normal Maps OpenGL (+Y) preparados para Unity (glTFast)',
    isHdrp
      ? 'Perfil HDRP: R=Metallic, G=AO, B=Detail, A=Smoothness (1 - Roughness)'
      : 'Perfil URP/Standard: R=Metallic, A=Smoothness (1 - Roughness)',
  ];

  const stripped = stripDracoExtension(doc);
  if (stripped) {
    transformationsApplied.push('Compresión Draco removida para importación directa con glTFast');
  } else {
    transformationsApplied.push('Exportación sin Draco para compatibilidad estándar con Unity');
  }

  const secondaryLods = lodDocs.filter((lod) => lod.level > 0);
  if (options.includeLods && secondaryLods.length > 0) {
    renameAssetForLod(doc, stem, 0);
  }

  onProgress?.(`Serializando .glb para ${isHdrp ? 'Unity HDRP' : 'Unity URP'}...`, 30);
  const mainGlbBytes = await io.writeBinary(doc);
  const extraFiles = new Map<string, Uint8Array>();

  if (options.packageMode === 'zip' && options.includeLods && secondaryLods.length > 0) {
    for (const lod of secondaryLods) {
      stripDracoExtension(lod.doc);
      renameAssetForLod(lod.doc, stem, lod.level);
      const bytes = await io.writeBinary(lod.doc);
      extraFiles.set(`lods/${stem}_LOD${lod.level}.glb`, bytes);
    }
    transformationsApplied.push(
      `LOD0 en el .glb principal + nomenclatura _LOD1.._LOD${secondaryLods[secondaryLods.length - 1].level} en lods/ para LODGroup`,
    );
  }

  let textures: ExportedTextureRecord[] = [];
  if (options.packageMode === 'zip' && options.extractEngineTextures) {
    const extracted = await extractEngineTextures(doc, options.target, onProgress);
    textures = extracted.map((item) => {
      extraFiles.set(item.record.filePath, item.bytes);
      return item.record;
    });
    if (textures.length > 0) {
      transformationsApplied.push(
        isHdrp
          ? `Generadas ${textures.length} texturas (incluyendo HDRP Mask Map)`
          : `Generadas ${textures.length} texturas (incluyendo Metallic-Smoothness)`,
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
