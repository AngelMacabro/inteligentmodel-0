import type { ViewportEngine } from '@/engine/ViewportEngine';
import type { CompareMode, MaterialPatch, TextureSlot } from '@/types/scene';

let activeEngine: ViewportEngine | null = null;

export function registerViewportEngine(engine: ViewportEngine): void {
  activeEngine = engine;
}

export function unregisterViewportEngine(engine: ViewportEngine): void {
  if (activeEngine === engine) {
    activeEngine = null;
  }
}

export const viewportBridge = {
  updateMaterial(materialId: string, patch: MaterialPatch): void {
    activeEngine?.updateMaterial(materialId, patch);
  },

  replaceMaterialTexture(materialId: string, slot: TextureSlot, file: File): Promise<void> {
    if (!activeEngine) return Promise.resolve();
    return activeEngine.replaceMaterialTexture(materialId, slot, file);
  },

  removeMaterialTexture(materialId: string, slot: TextureSlot): void {
    activeEngine?.removeMaterialTexture(materialId, slot);
  },

  getTextureImage(textureId: string): TexImageSource | null {
    return activeEngine?.getTextureImage(textureId) ?? null;
  },

  frameNode(nodeId: string): void {
    activeEngine?.frameNode(nodeId);
  },

  exportCurrentOriginalGlb(): Promise<ArrayBuffer> {
    if (!activeEngine) {
      return Promise.reject(new Error('Visor 3D no inicializado.'));
    }
    return activeEngine.exportCurrentOriginalGlb();
  },

  setOptimizedGlbBuffer(buffer: ArrayBuffer): Promise<void> {
    if (!activeEngine) return Promise.resolve();
    return activeEngine.setOptimizedGlbBuffer(buffer);
  },

  clearOptimizedAsset(): void {
    activeEngine?.clearOptimizedAsset();
  },

  setCompareMode(mode: CompareMode): void {
    activeEngine?.setCompareMode(mode);
  },

  setSplitRatio(ratio: number): void {
    activeEngine?.setSplitRatio(ratio);
  },
};
