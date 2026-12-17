import { Material, type Document, type Texture } from '@gltf-transform/core';
import { sanitizeFileStem } from '@/pipeline/exporters/engineTransforms';
import {
  invertNormalMapGreenChannel,
  packOrmChannels,
  packUnityMaskMap,
  packUnityMetallicSmoothness,
} from '@/pipeline/textures';
import type { ExportedTextureRecord, ExportTarget } from '@/types/scene';

export interface ExtractedTextureFile {
  record: ExportedTextureRecord;
  bytes: Uint8Array;
}

async function decodeTextureToRgba(
  tex: Texture,
  targetW?: number,
  targetH?: number,
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }

  const raw = tex.getImage();
  if (!raw || raw.byteLength === 0) return null;

  const exactCopy = new Uint8Array(raw.byteLength);
  exactCopy.set(raw);
  const blob = new Blob([exactCopy.buffer], { type: tex.getMimeType() || 'image/png' });
  const bmp = await createImageBitmap(blob);

  try {
    const width = targetW && targetW > 0 ? targetW : bmp.width;
    const height = targetH && targetH > 0 ? targetH : bmp.height;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { rgba: imgData.data, width, height };
  } finally {
    bmp.close();
  }
}

async function encodeRgbaToPng(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo obtener contexto 2D en OffscreenCanvas.');
  }
  const exactRgba = new Uint8ClampedArray(rgba.length);
  exactRgba.set(rgba);
  ctx.putImageData(new ImageData(exactRgba, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function normalizeDirectXNormalMapsInDocument(
  doc: Document,
  directxMaterialNames: string[],
): Promise<number> {
  if (
    directxMaterialNames.length === 0 ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    return 0;
  }

  const targetNames = new Set(directxMaterialNames);
  const processedTextures = new Map<Texture, Uint8Array>();
  let normalizedCount = 0;

  for (const mat of doc.getRoot().listMaterials()) {
    if (!targetNames.has(mat.getName())) continue;
    const normalTex = mat.getNormalTexture();
    if (!normalTex) continue;

    let invertedPng = processedTextures.get(normalTex);
    if (!invertedPng) {
      const decoded = await decodeTextureToRgba(normalTex);
      if (!decoded) continue;
      const invertedRgba = invertNormalMapGreenChannel(decoded.rgba);
      invertedPng = await encodeRgbaToPng(invertedRgba, decoded.width, decoded.height);
      processedTextures.set(normalTex, invertedPng);
    }

    const matParents = normalTex.listParents().filter((p) => p instanceof Material);
    const hasNonFlaggedParent = matParents.some(
      (p) => p instanceof Material && !targetNames.has(p.getName()),
    );

    if (hasNonFlaggedParent) {
      const clonedTex = doc
        .createTexture(`${normalTex.getName() || 'Normal'}_OpenGL`)
        .setImage(invertedPng)
        .setMimeType('image/png');
      mat.setNormalTexture(clonedTex);
    } else {
      normalTex.setImage(invertedPng);
      normalTex.setMimeType('image/png');
    }

    normalizedCount += 1;
  }

  return normalizedCount;
}

export async function extractEngineTextures(
  doc: Document,
  target: ExportTarget,
  onProgress?: (stage: string, percent: number) => void,
): Promise<ExtractedTextureFile[]> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return [];
  }

  const materials = doc.getRoot().listMaterials();
  const results: ExtractedTextureFile[] = [];

  for (let i = 0; i < materials.length; i++) {
    const mat = materials[i];
    const matName = mat.getName() || `Material_${i + 1}`;
    const matStem = sanitizeFileStem(matName);

    onProgress?.(
      `Empaquetando texturas (${i + 1}/${materials.length})...`,
      45 + Math.round(((i + 1) / Math.max(materials.length, 1)) * 25),
    );

    const baseColorTex = mat.getBaseColorTexture();
    if (baseColorTex) {
      const decoded = await decodeTextureToRgba(baseColorTex);
      if (decoded) {
        const png = await encodeRgbaToPng(decoded.rgba, decoded.width, decoded.height);
        results.push({
          bytes: png,
          record: {
            filePath: `textures/T_${matStem}_BaseColor.png`,
            materialName: matName,
            slot: 'BaseColor',
            colorSpace: 'srgb',
            srgbFlag: true,
            width: decoded.width,
            height: decoded.height,
            engineNote: 'Albedo / Base Color (sRGB ON)',
          },
        });
      }
    }

    const emissiveTex = mat.getEmissiveTexture();
    if (emissiveTex) {
      const decoded = await decodeTextureToRgba(emissiveTex);
      if (decoded) {
        const png = await encodeRgbaToPng(decoded.rgba, decoded.width, decoded.height);
        results.push({
          bytes: png,
          record: {
            filePath: `textures/T_${matStem}_Emissive.png`,
            materialName: matName,
            slot: 'Emissive',
            colorSpace: 'srgb',
            srgbFlag: true,
            width: decoded.width,
            height: decoded.height,
            engineNote: 'Emissive (sRGB ON)',
          },
        });
      }
    }

    const normalTex = mat.getNormalTexture();
    if (normalTex) {
      const decoded = await decodeTextureToRgba(normalTex);
      if (decoded) {
        const isDirectX = target === 'unreal-5';
        const finalRgba = isDirectX
          ? invertNormalMapGreenChannel(decoded.rgba)
          : decoded.rgba;
        const png = await encodeRgbaToPng(finalRgba, decoded.width, decoded.height);
        results.push({
          bytes: png,
          record: {
            filePath: isDirectX
              ? `textures/T_${matStem}_Normal_DX.png`
              : `textures/T_${matStem}_Normal_GL.png`,
            materialName: matName,
            slot: 'Normal',
            colorSpace: 'linear',
            srgbFlag: false,
            width: decoded.width,
            height: decoded.height,
            engineNote: isDirectX
              ? 'DirectX (-Y invertido) · Compression: Normalmap'
              : 'OpenGL (+Y) · Texture Type: Normal map',
          },
        });
      }
    }

    const mrTex = mat.getMetallicRoughnessTexture();
    const aoTex = mat.getOcclusionTexture();
    if (mrTex || aoTex) {
      const refTex = mrTex ?? aoTex!;
      const refSize = refTex.getSize();
      const baseW = refSize?.[0] && refSize[0] > 0 ? refSize[0] : undefined;
      const baseH = refSize?.[1] && refSize[1] > 0 ? refSize[1] : undefined;

      const mrDecoded = mrTex ? await decodeTextureToRgba(mrTex, baseW, baseH) : null;
      const w = mrDecoded?.width ?? baseW ?? 0;
      const h = mrDecoded?.height ?? baseH ?? 0;
      const aoDecoded = aoTex ? await decodeTextureToRgba(aoTex, w || undefined, h || undefined) : null;

      const finalW = mrDecoded?.width ?? aoDecoded?.width ?? 0;
      const finalH = mrDecoded?.height ?? aoDecoded?.height ?? 0;

      if (finalW > 0 && finalH > 0) {
        const mrRgba = mrDecoded?.rgba ?? null;
        const aoRgba = aoDecoded?.rgba ?? null;

        if (target === 'godot-4' || target === 'unreal-5') {
          const orm = packOrmChannels(
            aoRgba,
            mrRgba,
            mrRgba,
            finalW,
            finalH,
            mat.getRoughnessFactor(),
            mat.getMetallicFactor(),
          );
          const png = await encodeRgbaToPng(orm, finalW, finalH);
          results.push({
            bytes: png,
            record: {
              filePath: `textures/T_${matStem}_ORM.png`,
              materialName: matName,
              slot: 'ORM',
              colorSpace: 'linear',
              srgbFlag: false,
              width: finalW,
              height: finalH,
              engineNote: 'R=AO, G=Roughness, B=Metallic · sRGB OFF',
            },
          });
        } else if (target === 'unity-urp') {
          const ms = packUnityMetallicSmoothness(
            mrRgba,
            mrRgba,
            finalW,
            finalH,
            mat.getMetallicFactor(),
            mat.getRoughnessFactor(),
          );
          const png = await encodeRgbaToPng(ms, finalW, finalH);
          results.push({
            bytes: png,
            record: {
              filePath: `textures/T_${matStem}_MetallicSmoothness.png`,
              materialName: matName,
              slot: 'MetallicSmoothness',
              colorSpace: 'linear',
              srgbFlag: false,
              width: finalW,
              height: finalH,
              engineNote: 'R=Metallic, A=Smoothness (1-Roughness) · sRGB OFF',
            },
          });
        } else if (target === 'unity-hdrp') {
          const mask = packUnityMaskMap(
            mrRgba,
            aoRgba,
            mrRgba,
            finalW,
            finalH,
            mat.getMetallicFactor(),
            mat.getRoughnessFactor(),
          );
          const png = await encodeRgbaToPng(mask, finalW, finalH);
          results.push({
            bytes: png,
            record: {
              filePath: `textures/T_${matStem}_MaskMap.png`,
              materialName: matName,
              slot: 'MaskMap',
              colorSpace: 'linear',
              srgbFlag: false,
              width: finalW,
              height: finalH,
              engineNote: 'HDRP Mask Map: R=Met, G=AO, B=Detail, A=Smoothness · sRGB OFF',
            },
          });
        }
      }
    }
  }

  return results;
}
