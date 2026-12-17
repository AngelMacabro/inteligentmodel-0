import type { Document } from '@gltf-transform/core';
import type { OptimizationConfig } from '@/types/scene';

export function nearestPowerOfTwo(n: number, maxSize: number): number {
  const clampedMax = Math.max(4, maxSize);
  const clamped = Math.min(Math.max(4, n), clampedMax);
  const exp = Math.round(Math.log2(clamped));
  return Math.min(clampedMax, Math.max(4, 2 ** exp));
}

export function computeTargetTextureDimensions(
  width: number,
  height: number,
  maxSize: number,
  forcePOT: boolean,
): { width: number; height: number; changed: boolean } {
  if (width <= 0 || height <= 0) {
    return { width, height, changed: false };
  }

  let targetW = width;
  let targetH = height;

  const longest = Math.max(targetW, targetH);
  if (longest > maxSize) {
    const scale = maxSize / longest;
    targetW = Math.max(4, Math.round(targetW * scale));
    targetH = Math.max(4, Math.round(targetH * scale));
  }

  if (forcePOT) {
    targetW = nearestPowerOfTwo(targetW, maxSize);
    targetH = nearestPowerOfTwo(targetH, maxSize);
  }

  return {
    width: targetW,
    height: targetH,
    changed: targetW !== width || targetH !== height,
  };
}

export function invertNormalMapGreenChannel(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < out.length; i += 4) {
    out[i + 1] = 255 - out[i + 1];
  }
  return out;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export function packOrmChannels(
  ao: Uint8ClampedArray | null,
  roughness: Uint8ClampedArray | null,
  metallic: Uint8ClampedArray | null,
  width: number,
  height: number,
  roughnessFactor = 1,
  metallicFactor = 1,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const defaultR = clampByte(roughnessFactor * 255);
  const defaultM = clampByte(metallicFactor * 255);

  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    out[i] = ao ? ao[i] : 255;
    out[i + 1] = roughness ? roughness[i + 1] : defaultR;
    out[i + 2] = metallic ? metallic[i + 2] : defaultM;
    out[i + 3] = 255;
  }

  return out;
}

export function packUnityMaskMap(
  metallic: Uint8ClampedArray | null,
  ao: Uint8ClampedArray | null,
  roughness: Uint8ClampedArray | null,
  width: number,
  height: number,
  metallicFactor = 1,
  roughnessFactor = 1,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const defaultM = clampByte(metallicFactor * 255);
  const defaultRoughness = clampByte(roughnessFactor * 255);

  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    const roughVal = roughness ? roughness[i + 1] : defaultRoughness;
    out[i] = metallic ? metallic[i + 2] : defaultM;
    out[i + 1] = ao ? ao[i] : 255;
    out[i + 2] = 0;
    out[i + 3] = 255 - roughVal;
  }

  return out;
}

export function packUnityMetallicSmoothness(
  metallic: Uint8ClampedArray | null,
  roughness: Uint8ClampedArray | null,
  width: number,
  height: number,
  metallicFactor = 1,
  roughnessFactor = 1,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);
  const defaultM = clampByte(metallicFactor * 255);
  const defaultRoughness = clampByte(roughnessFactor * 255);

  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    const metalVal = metallic ? metallic[i + 2] : defaultM;
    const roughVal = roughness ? roughness[i + 1] : defaultRoughness;
    out[i] = metalVal;
    out[i + 1] = metalVal;
    out[i + 2] = metalVal;
    out[i + 3] = 255 - roughVal;
  }

  return out;
}

export async function optimizeDocumentTextures(
  doc: Document,
  config: OptimizationConfig,
  onProgress?: (stage: string, percent: number) => void,
): Promise<{ processed: number; resized: number; bytesSaved: number }> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { processed: 0, resized: 0, bytesSaved: 0 };
  }

  const textures = doc.getRoot().listTextures();
  if (textures.length === 0) {
    return { processed: 0, resized: 0, bytesSaved: 0 };
  }

  const targetMime =
    config.textureFormat === 'webp'
      ? 'image/webp'
      : config.textureFormat === 'jpeg'
        ? 'image/jpeg'
        : 'image/png';
  let processed = 0;
  let resized = 0;
  let bytesSaved = 0;

  for (let idx = 0; idx < textures.length; idx++) {
    const tex = textures[idx];
    const imgBytes = tex.getImage();
    if (!imgBytes || imgBytes.byteLength === 0) continue;

    const currentMime = tex.getMimeType() || 'image/png';
    const pct = 60 + Math.round(((idx + 1) / textures.length) * 20);
    onProgress?.(`Optimizando textura ${idx + 1}/${textures.length}...`, pct);

    const exactCopy = new Uint8Array(imgBytes.byteLength);
    exactCopy.set(imgBytes);
    const blob = new Blob([exactCopy.buffer], { type: currentMime });

    const bmp = await createImageBitmap(blob);
    try {
      const dims = computeTargetTextureDimensions(
        bmp.width,
        bmp.height,
        config.maxTextureSize,
        config.forcePowerOfTwo,
      );

      if (!dims.changed && currentMime === targetMime) {
        processed += 1;
        continue;
      }

      const canvas = new OffscreenCanvas(dims.width, dims.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.drawImage(bmp, 0, 0, dims.width, dims.height);
      const encodedBlob = await canvas.convertToBlob({
        type: targetMime,
        quality: targetMime === 'image/webp' || targetMime === 'image/jpeg' ? 0.88 : undefined,
      });
      const encodedBytes = new Uint8Array(await encodedBlob.arrayBuffer());

      if (dims.changed || encodedBytes.byteLength < imgBytes.byteLength) {
        bytesSaved += Math.max(0, imgBytes.byteLength - encodedBytes.byteLength);
        tex.setImage(encodedBytes);
        tex.setMimeType(targetMime);
        if (dims.changed) {
          resized += 1;
        }
      }
      processed += 1;
    } finally {
      bmp.close();
    }
  }

  return { processed, resized, bytesSaved };
}
