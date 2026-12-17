import type { LodLevelResult } from '@/types/scene';

let optimizedGlbBuffer: ArrayBuffer | null = null;
const lodBuffers = new Map<number, ArrayBuffer>();

export function setOptimizationArtifacts(
  mainBuffer: ArrayBuffer,
  lods: LodLevelResult[],
): void {
  optimizedGlbBuffer = mainBuffer;
  lodBuffers.clear();
  for (const lod of lods) {
    lodBuffers.set(lod.level, lod.glbBuffer);
  }
}

export function getOptimizedGlbBuffer(): ArrayBuffer | null {
  return optimizedGlbBuffer;
}

export function getLodGlbBuffer(level: number): ArrayBuffer | null {
  return lodBuffers.get(level) ?? null;
}

export function clearOptimizationArtifacts(): void {
  optimizedGlbBuffer = null;
  lodBuffers.clear();
}
