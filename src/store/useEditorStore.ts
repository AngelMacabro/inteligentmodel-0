import { create } from 'zustand';
import type { VirtualInputFile } from '@/engine/loaders/fileResolver';
import type {
  CameraPreset,
  CompareMode,
  ExportPackageMode,
  ExportReport,
  ExportTarget,
  InspectorTab,
  IrSummary,
  LightingConfig,
  LodSummary,
  OptimizationConfig,
  OptimizationMetrics,
  OptimizationPreset,
  SceneNodeInfo,
  SceneReport,
  ShadingMode,
  TextureInspectorTarget,
  WorkerCapabilities,
} from '@/types/scene';

export const OPTIMIZATION_PRESETS: Record<
  Exclude<OptimizationPreset, 'custom'>,
  OptimizationConfig
> = {
  'mobile-vr': {
    preset: 'mobile-vr',
    weldVertices: true,
    deduplicateResources: true,
    pruneOrphans: true,
    freezeTransforms: true,
    centerPivotToBase: true,
    joinMeshes: true,
    targetMaxSizeMeters: null,
    simplifyRatio: 0.35,
    generateLods: true,
    lodLevels: [1.0, 0.5, 0.25],
    maxTextureSize: 1024,
    forcePowerOfTwo: true,
    textureFormat: 'webp',
  },
  web: {
    preset: 'web',
    weldVertices: true,
    deduplicateResources: true,
    pruneOrphans: true,
    freezeTransforms: true,
    centerPivotToBase: false,
    joinMeshes: true,
    targetMaxSizeMeters: null,
    simplifyRatio: 0.6,
    generateLods: false,
    lodLevels: [1.0, 0.5, 0.25],
    maxTextureSize: 1024,
    forcePowerOfTwo: true,
    textureFormat: 'webp',
  },
  'desktop-console': {
    preset: 'desktop-console',
    weldVertices: true,
    deduplicateResources: true,
    pruneOrphans: true,
    freezeTransforms: true,
    centerPivotToBase: false,
    joinMeshes: false,
    targetMaxSizeMeters: null,
    simplifyRatio: 0.65,
    generateLods: true,
    lodLevels: [1.0, 0.6, 0.3],
    maxTextureSize: 2048,
    forcePowerOfTwo: true,
    textureFormat: 'png',
  },
};

export const INITIAL_LIGHTING: LightingConfig = {
  preset: 'studio',
  rotationDeg: 0,
  exposure: 1.05,
  shadowsEnabled: true,
};

export const INITIAL_IR_SUMMARY: IrSummary = {
  status: 'idle',
  byteSize: 0,
  scenes: 0,
  meshes: 0,
  materials: 0,
  textures: 0,
  extensions: [],
};

export type WorkerStatus = 'initializing' | 'ready' | 'busy' | 'error';
export type OptimizationStatus = 'idle' | 'running' | 'done' | 'error';

interface EditorState {
  shadingMode: ShadingMode;
  showGrid: boolean;
  showAxes: boolean;
  lighting: LightingConfig;
  selectedNodeId: string | null;
  selectedMaterialId: string | null;
  inspectedTexture: TextureInspectorTarget | null;
  activeTab: InspectorTab;
  exportTarget: ExportTarget;
  optimizationConfig: OptimizationConfig;
  compareMode: CompareMode;
  splitRatio: number;
  activeLodLevel: number;
  optimizationStatus: OptimizationStatus;
  optimizationProgress: { stage: string; percent: number } | null;
  optimizationError: string | null;
  optimizationMetrics: OptimizationMetrics | null;
  lodSummaries: LodSummary[];
  exportPackageMode: ExportPackageMode;
  exportUseOptimized: boolean;
  exportIncludeLods: boolean;
  exportSelectedLod: number;
  exportExtractTextures: boolean;
  exportBakeUnrealScaleCm: boolean;
  exportStatus: OptimizationStatus;
  exportProgress: { stage: string; percent: number } | null;
  exportError: string | null;
  lastExportReport: ExportReport | null;
  lastExportFileName: string | null;
  sceneReport: SceneReport | null;
  optimizedSceneReport: SceneReport | null;
  irSummary: IrSummary;
  isLoadingAsset: boolean;
  loadingStage: string | null;
  loadError: string | null;
  pendingImportFiles: { files: VirtualInputFile[]; seq: number } | null;
  resetSceneSeq: number;
  fps: number;
  workerStatus: WorkerStatus;
  workerCapabilities: WorkerCapabilities | null;
  workerError: string | null;
  cameraCommand: { preset: CameraPreset; seq: number } | null;

  setShadingMode: (mode: ShadingMode) => void;
  setShowGrid: (show: boolean) => void;
  setShowAxes: (show: boolean) => void;
  updateLighting: (patch: Partial<LightingConfig>) => void;
  setSelectedNodeId: (id: string | null) => void;
  setSelectedMaterialId: (id: string | null) => void;
  setInspectedTexture: (target: TextureInspectorTarget | null) => void;
  setActiveTab: (tab: InspectorTab) => void;
  setExportTarget: (target: ExportTarget) => void;
  applyOptimizationPreset: (preset: Exclude<OptimizationPreset, 'custom'>) => void;
  updateOptimizationConfig: (patch: Partial<OptimizationConfig>) => void;
  setCompareMode: (mode: CompareMode) => void;
  setSplitRatio: (ratio: number) => void;
  setActiveLodLevel: (level: number) => void;
  setOptimizationState: (patch: {
    optimizationStatus?: OptimizationStatus;
    optimizationProgress?: { stage: string; percent: number } | null;
    optimizationError?: string | null;
    optimizationMetrics?: OptimizationMetrics | null;
    lodSummaries?: LodSummary[];
  }) => void;
  resetOptimization: () => void;
  updateExportSettings: (patch: {
    exportPackageMode?: ExportPackageMode;
    exportUseOptimized?: boolean;
    exportIncludeLods?: boolean;
    exportSelectedLod?: number;
    exportExtractTextures?: boolean;
    exportBakeUnrealScaleCm?: boolean;
  }) => void;
  setExportState: (patch: {
    exportStatus?: OptimizationStatus;
    exportProgress?: { stage: string; percent: number } | null;
    exportError?: string | null;
    lastExportReport?: ExportReport | null;
    lastExportFileName?: string | null;
  }) => void;
  resetExportState: () => void;
  setSceneReport: (report: SceneReport | null) => void;
  setOptimizedSceneReport: (report: SceneReport | null) => void;
  setIrSummary: (summary: IrSummary) => void;
  setLoadingState: (isLoading: boolean, stage?: string | null, error?: string | null) => void;
  requestImportFiles: (files: VirtualInputFile[]) => void;
  requestResetDemo: () => void;
  toggleNodeVisibility: (nodeId: string) => void;
  setFps: (fps: number) => void;
  setWorkerState: (
    status: WorkerStatus,
    capabilities?: WorkerCapabilities | null,
    error?: string | null,
  ) => void;
  triggerCameraCommand: (preset: CameraPreset) => void;
}

function toggleVisibilityInTree(nodes: SceneNodeInfo[], targetId: string): SceneNodeInfo[] {
  return nodes.map((node) => {
    if (node.id === targetId) {
      return { ...node, visible: !node.visible };
    }
    if (node.children.length > 0) {
      return { ...node, children: toggleVisibilityInTree(node.children, targetId) };
    }
    return node;
  });
}

export const useEditorStore = create<EditorState>((set) => ({
  shadingMode: 'lit',
  showGrid: true,
  showAxes: true,
  lighting: INITIAL_LIGHTING,
  selectedNodeId: null,
  selectedMaterialId: null,
  inspectedTexture: null,
  activeTab: 'scene',
  exportTarget: 'godot-4',
  optimizationConfig: OPTIMIZATION_PRESETS['desktop-console'],
  compareMode: 'original',
  splitRatio: 0.5,
  activeLodLevel: 0,
  optimizationStatus: 'idle',
  optimizationProgress: null,
  optimizationError: null,
  optimizationMetrics: null,
  lodSummaries: [],
  exportPackageMode: 'zip',
  exportUseOptimized: true,
  exportIncludeLods: true,
  exportSelectedLod: 0,
  exportExtractTextures: true,
  exportBakeUnrealScaleCm: false,
  exportStatus: 'idle',
  exportProgress: null,
  exportError: null,
  lastExportReport: null,
  lastExportFileName: null,
  sceneReport: null,
  optimizedSceneReport: null,
  irSummary: INITIAL_IR_SUMMARY,
  isLoadingAsset: false,
  loadingStage: null,
  loadError: null,
  pendingImportFiles: null,
  resetSceneSeq: 0,
  fps: 0,
  workerStatus: 'initializing',
  workerCapabilities: null,
  workerError: null,
  cameraCommand: null,

  setShadingMode: (shadingMode) => set({ shadingMode }),
  setShowGrid: (showGrid) => set({ showGrid }),
  setShowAxes: (showAxes) => set({ showAxes }),
  updateLighting: (patch) =>
    set((state) => ({
      lighting: { ...state.lighting, ...patch },
    })),
  setSelectedNodeId: (selectedNodeId) => set({ selectedNodeId }),
  setSelectedMaterialId: (selectedMaterialId) => set({ selectedMaterialId }),
  setInspectedTexture: (inspectedTexture) => set({ inspectedTexture }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setExportTarget: (exportTarget) => set({ exportTarget }),
  applyOptimizationPreset: (preset) =>
    set({ optimizationConfig: { ...OPTIMIZATION_PRESETS[preset] } }),
  updateOptimizationConfig: (patch) =>
    set((state) => ({
      optimizationConfig: {
        ...state.optimizationConfig,
        ...patch,
        preset: patch.preset ?? 'custom',
      },
    })),
  setCompareMode: (compareMode) => set({ compareMode }),
  setSplitRatio: (splitRatio) => set({ splitRatio }),
  setActiveLodLevel: (activeLodLevel) => set({ activeLodLevel }),
  setOptimizationState: (patch) => set((state) => ({ ...state, ...patch })),
  resetOptimization: () =>
    set({
      compareMode: 'original',
      splitRatio: 0.5,
      activeLodLevel: 0,
      optimizationStatus: 'idle',
      optimizationProgress: null,
      optimizationError: null,
      optimizationMetrics: null,
      lodSummaries: [],
      optimizedSceneReport: null,
      exportSelectedLod: 0,
    }),
  updateExportSettings: (patch) => set((state) => ({ ...state, ...patch })),
  setExportState: (patch) => set((state) => ({ ...state, ...patch })),
  resetExportState: () =>
    set({
      exportSelectedLod: 0,
      exportStatus: 'idle',
      exportProgress: null,
      exportError: null,
      lastExportReport: null,
      lastExportFileName: null,
    }),
  setSceneReport: (sceneReport) => set({ sceneReport }),
  setOptimizedSceneReport: (optimizedSceneReport) => set({ optimizedSceneReport }),
  setIrSummary: (irSummary) => set({ irSummary }),
  setLoadingState: (isLoadingAsset, loadingStage = null, loadError = null) =>
    set({ isLoadingAsset, loadingStage, loadError }),
  requestImportFiles: (files) =>
    set((state) => ({
      pendingImportFiles: {
        files,
        seq: (state.pendingImportFiles?.seq ?? 0) + 1,
      },
    })),
  requestResetDemo: () =>
    set((state) => ({
      resetSceneSeq: state.resetSceneSeq + 1,
    })),
  toggleNodeVisibility: (nodeId) =>
    set((state) => {
      if (!state.sceneReport) return state;
      return {
        sceneReport: {
          ...state.sceneReport,
          nodes: toggleVisibilityInTree(state.sceneReport.nodes, nodeId),
        },
      };
    }),
  setFps: (fps) => set({ fps }),
  setWorkerState: (workerStatus, capabilities, error = null) =>
    set((state) => ({
      workerStatus,
      workerCapabilities: capabilities !== undefined ? capabilities : state.workerCapabilities,
      workerError: error,
    })),
  triggerCameraCommand: (preset) =>
    set((state) => ({
      cameraCommand: { preset, seq: (state.cameraCommand?.seq ?? 0) + 1 },
    })),
}));
