export type ShadingMode =
  | 'lit'
  | 'clay'
  | 'wireframe'
  | 'wireframe-overlay'
  | 'albedo'
  | 'normal'
  | 'roughness'
  | 'metallic'
  | 'ao'
  | 'uv-checker'
  | 'face-orientation';

export type CameraPreset = 'perspective' | 'front' | 'right' | 'top' | 'frame';

export type EnvironmentPreset = 'studio' | 'neutral' | 'outdoor' | 'dark';

export interface LightingConfig {
  preset: EnvironmentPreset;
  rotationDeg: number;
  exposure: number;
  shadowsEnabled: boolean;
}

export interface IrSummary {
  status: 'idle' | 'building' | 'ready' | 'error';
  byteSize: number;
  scenes: number;
  meshes: number;
  materials: number;
  textures: number;
  extensions: string[];
  error?: string;
}

export type ExportTarget = 'godot-4' | 'unity-urp' | 'unity-hdrp' | 'unreal-5';

export type OptimizationPreset = 'mobile-vr' | 'web' | 'desktop-console' | 'custom';

export type InspectorTab = 'scene' | 'materials' | 'health' | 'optimize' | 'export';

export type CompareMode = 'original' | 'optimized' | 'split';

export type HealthSeverity = 'info' | 'warning' | 'error';

export interface HealthIssue {
  id: string;
  severity: HealthSeverity;
  title: string;
  description: string;
  targetNodeId?: string;
  targetMaterialId?: string;
  suggestion?: string;
}

export interface GeometryAttributesInfo {
  hasNormals: boolean;
  hasUV0: boolean;
  hasUV1: boolean;
  hasTangents: boolean;
  hasVertexColors: boolean;
  hasSkinning: boolean;
}

export interface SceneNodeInfo {
  id: string;
  name: string;
  type: 'Group' | 'Mesh' | 'Light' | 'Bone' | 'Scene';
  visible: boolean;
  scale: [number, number, number];
  hasNonUniformScale: boolean;
  hasNegativeScale: boolean;
  vertexCount: number;
  triangleCount: number;
  materialIds: string[];
  attributes?: GeometryAttributesInfo;
  children: SceneNodeInfo[];
}

export type TextureSlot = 'baseColor' | 'normal' | 'roughness' | 'metallic' | 'ao' | 'emissive';

export interface TextureChannelInfo {
  id: string;
  slot: TextureSlot;
  name: string;
  width: number;
  height: number;
  isPowerOfTwo: boolean;
  colorSpace: 'srgb' | 'linear';
  estimatedVramBytes: number;
}

export interface MaterialInfo {
  id: string;
  name: string;
  baseColorHex: string;
  opacity: number;
  metallic: number;
  roughness: number;
  emissiveHex: string;
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided: boolean;
  normalConvention: 'opengl' | 'directx';
  textures: TextureChannelInfo[];
}

export interface MaterialPatch {
  baseColorHex?: string;
  metallic?: number;
  roughness?: number;
  emissiveHex?: string;
  opacity?: number;
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided?: boolean;
  normalConvention?: 'opengl' | 'directx';
}

export interface TextureInspectorTarget {
  materialId: string;
  materialName: string;
  texture: TextureChannelInfo;
}

export interface BoundingBoxInfo {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
}

export interface SceneReport {
  assetName: string;
  sourceFormat: 'demo' | 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl';
  fileSizeBytes: number;
  missingResources: string[];
  convertedLegacyMaterials: number;
  totalVertices: number;
  totalTriangles: number;
  meshCount: number;
  drawCallEstimate: number;
  materialCount: number;
  estimatedVramBytes: number;
  boundingBox: BoundingBoxInfo;
  nodes: SceneNodeInfo[];
  materials: MaterialInfo[];
  issues: HealthIssue[];
}

export interface OptimizationConfig {
  preset: OptimizationPreset;
  weldVertices: boolean;
  deduplicateResources: boolean;
  pruneOrphans: boolean;
  freezeTransforms: boolean;
  centerPivotToBase: boolean;
  joinMeshes: boolean;
  targetMaxSizeMeters: number | null;
  simplifyRatio: number; // 0.05 - 1.0 (1.0 = no simplification)
  generateLods: boolean;
  lodLevels: [number, number, number];
  maxTextureSize: 512 | 1024 | 2048 | 4096;
  forcePowerOfTwo: boolean;
  textureFormat: 'webp' | 'png' | 'jpeg' | 'ktx2';
}

export interface DocumentStatsSnapshot {
  vertices: number;
  triangles: number;
  meshes: number;
  materials: number;
  textures: number;
  byteSize: number;
  estimatedVramBytes: number;
}

export interface OptimizationMetrics {
  before: DocumentStatsSnapshot;
  after: DocumentStatsSnapshot;
  durationMs: number;
  texturesResized: number;
  stepsApplied: string[];
}

export interface LodSummary {
  level: number;
  name: string;
  ratio: number;
  vertices: number;
  triangles: number;
  byteSize: number;
}

export interface LodLevelResult extends LodSummary {
  glbBuffer: ArrayBuffer;
}

export interface OptimizationWorkerResult {
  glbBuffer: ArrayBuffer;
  metrics: OptimizationMetrics;
  lods: LodLevelResult[];
}

export type ExportPackageMode = 'glb' | 'zip';

export interface ExportOptions {
  target: ExportTarget;
  assetName: string;
  packageMode: ExportPackageMode;
  useOptimized: boolean;
  includeLods: boolean;
  selectedLodLevel?: number;
  extractEngineTextures: boolean;
  bakeUnrealScaleCm: boolean;
  directxMaterialNames?: string[];
}

export interface ExportedTextureRecord {
  filePath: string;
  materialName: string;
  slot: string;
  colorSpace: 'srgb' | 'linear';
  srgbFlag: boolean;
  width: number;
  height: number;
  engineNote: string;
}

export interface ExportReport {
  generator: string;
  exportedAt: string;
  target: ExportTarget;
  engineName: string;
  assetName: string;
  packageMode: ExportPackageMode;
  totalByteSize: number;
  filesIncluded: string[];
  metrics: {
    vertices: number;
    triangles: number;
    meshes: number;
    materials: number;
    textures: number;
  };
  textures: ExportedTextureRecord[];
  transformationsApplied: string[];
}

export interface ExportWorkerResult {
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  report: ExportReport;
}

export interface WorkerCapabilities {
  gltfTransformReady: boolean;
  meshoptReady: boolean;
  offscreenCanvasSupported: boolean;
  initTimeMs: number;
}

export type WorkerRequest =
  | { id: string; type: 'ping' }
  | { id: string; type: 'check-capabilities' }
  | { id: string; type: 'inspect-glb'; buffer: ArrayBuffer }
  | { id: string; type: 'optimize-glb'; buffer: ArrayBuffer; config: OptimizationConfig }
  | {
      id: string;
      type: 'export-engine';
      buffer: ArrayBuffer;
      lodBuffers: { level: number; buffer: ArrayBuffer }[];
      options: ExportOptions;
    };

export type WorkerResponse =
  | { id: string; type: 'pong'; timestamp: number }
  | { id: string; type: 'capabilities'; capabilities: WorkerCapabilities }
  | { id: string; type: 'glb-inspected'; summary: Omit<IrSummary, 'status' | 'error'> }
  | { id: string; type: 'progress'; stage: string; percent: number }
  | { id: string; type: 'optimized'; result: OptimizationWorkerResult }
  | { id: string; type: 'exported'; result: ExportWorkerResult }
  | { id: string; type: 'error'; message: string };
