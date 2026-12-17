import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DebugMaterials } from '@/engine/DebugMaterials';
import {
  buildEnvironmentTexture,
  ENVIRONMENT_PRESETS,
} from '@/engine/environments';
import type { LoadedAsset } from '@/engine/loaders/modelLoader';
import { runSceneHealthAudit } from '@/pipeline/audit';
import type {
  CameraPreset,
  CompareMode,
  EnvironmentPreset,
  GeometryAttributesInfo,
  MaterialInfo,
  MaterialPatch,
  SceneNodeInfo,
  SceneReport,
  ShadingMode,
  TextureChannelInfo,
  TextureSlot,
} from '@/types/scene';

export interface ViewportEngineOptions {
  container: HTMLElement;
  onSelectNode?: (nodeId: string | null) => void;
  onFpsUpdate?: (fps: number) => void;
  onSceneReport?: (report: SceneReport) => void;
  onOptimizedSceneReport?: (report: SceneReport | null) => void;
}

export function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

export function resolveMaterialNormalConvention(
  mat: THREE.MeshStandardMaterial,
): 'opengl' | 'directx' {
  if (mat.userData.baseNormalScaleY === undefined) {
    mat.userData.baseNormalScaleY = mat.normalScale.y !== 0 ? mat.normalScale.y : 1;
  }
  return mat.userData.normalConvention === 'directx' ? 'directx' : 'opengl';
}

export function applyMaterialNormalConvention(
  mat: THREE.MeshStandardMaterial,
  convention: 'opengl' | 'directx',
): void {
  const baseY =
    typeof mat.userData.baseNormalScaleY === 'number' && mat.userData.baseNormalScaleY !== 0
      ? mat.userData.baseNormalScaleY
      : mat.normalScale.y !== 0
        ? mat.normalScale.y
        : 1;
  mat.userData.baseNormalScaleY = baseY;
  mat.userData.normalConvention = convention;
  mat.normalScale.y = convention === 'directx' ? -baseY : baseY;
}

const TEXTURE_MATERIAL_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'lightMap',
  'specularMap',
] as const;

const SLOT_TO_PROP: Record<
  TextureSlot,
  'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'emissiveMap'
> = {
  baseColor: 'map',
  normal: 'normalMap',
  roughness: 'roughnessMap',
  metallic: 'metalnessMap',
  ao: 'aoMap',
  emissive: 'emissiveMap',
};

const PBR_TEXTURE_SLOTS: {
  prop: 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'emissiveMap';
  slot: TextureSlot;
  colorSpace: TextureChannelInfo['colorSpace'];
}[] = [
  { prop: 'map', slot: 'baseColor', colorSpace: 'srgb' },
  { prop: 'normalMap', slot: 'normal', colorSpace: 'linear' },
  { prop: 'roughnessMap', slot: 'roughness', colorSpace: 'linear' },
  { prop: 'metalnessMap', slot: 'metallic', colorSpace: 'linear' },
  { prop: 'aoMap', slot: 'ao', colorSpace: 'linear' },
  { prop: 'emissiveMap', slot: 'emissive', colorSpace: 'srgb' },
];

interface AssetMeta {
  assetName: string;
  sourceFormat: SceneReport['sourceFormat'];
  fileSizeBytes: number;
  missingResources: string[];
  convertedLegacyMaterials: number;
}

function disposeObjectTree(
  root: THREE.Object3D,
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
): void {
  const texturesToDispose = new Set<THREE.Texture>();
  const materialsToDispose = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const orig = originalMaterials.get(obj) ?? obj.material;
      const list = Array.isArray(orig) ? orig : [orig];
      for (const mat of list) {
        if (!mat) continue;
        materialsToDispose.add(mat);
        const matRecord = mat as unknown as Record<string, unknown>;
        for (const key of TEXTURE_MATERIAL_KEYS) {
          const maybeTex = matRecord[key];
          if (maybeTex instanceof THREE.Texture) {
            texturesToDispose.add(maybeTex);
          }
        }
      }
    }
  });

  for (const tex of texturesToDispose) {
    tex.dispose();
  }
  for (const mat of materialsToDispose) {
    mat.dispose();
  }
}

export class ViewportEngine {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget;
  private keyLight: THREE.DirectionalLight;

  private gridHelper: THREE.GridHelper;
  private axesHelper: THREE.AxesHelper;
  private selectionHelper: THREE.BoxHelper | null = null;

  private assetRoot: THREE.Group | null = null;
  private lastAssetMeta: AssetMeta | null = null;
  private currentAssetCleanup: (() => void) | null = null;
  private nodeMap = new Map<string, THREE.Object3D>();
  private originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private materialRegistry = new Map<string, THREE.MeshStandardMaterial>();
  private textureRegistry = new Map<string, THREE.Texture>();
  private dynamicTextureUrls = new Set<string>();
  private wireframeOverlays = new Map<THREE.Mesh, THREE.LineSegments>();

  private optimizedRoot: THREE.Group | null = null;
  private optimizedOriginalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private optimizedWireOverlays = new Map<THREE.Mesh, THREE.LineSegments>();
  private compareMode: CompareMode = 'original';
  private splitRatio = 0.5;

  private debugMaterials: DebugMaterials;

  private currentShadingMode: ShadingMode = 'lit';
  private animationFrameId: number | null = null;
  private resizeObserver: ResizeObserver;

  private pointerDownPos = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();

  private frameCount = 0;
  private lastFpsTime = performance.now();
  private disposed = false;

  private onSelectNode?: (nodeId: string | null) => void;
  private onFpsUpdate?: (fps: number) => void;
  private onSceneReport?: (report: SceneReport) => void;
  private onOptimizedSceneReport?: (report: SceneReport | null) => void;

  constructor(options: ViewportEngineOptions) {
    this.container = options.container;
    this.onSelectNode = options.onSelectNode;
    this.onFpsUpdate = options.onFpsUpdate;
    this.onSceneReport = options.onSceneReport;
    this.onOptimizedSceneReport = options.onOptimizedSceneReport;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'block h-full w-full outline-none';
    this.container.appendChild(this.canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0d12);

    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height, false);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.05, 500);
    this.camera.position.set(3.2, 2.2, 3.6);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.2;
    this.controls.maxDistance = 120;
    this.controls.target.set(0, 0.7, 0);
    this.controls.update();

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = buildEnvironmentTexture(this.pmremGenerator, 'studio');
    this.scene.environment = this.envRenderTarget.texture;

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x18181b, 0.45);
    this.scene.add(hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    this.keyLight.position.set(4, 7, 5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 25;
    this.keyLight.shadow.camera.left = -4;
    this.keyLight.shadow.camera.right = 4;
    this.keyLight.shadow.camera.top = 4;
    this.keyLight.shadow.camera.bottom = -4;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.gridHelper = new THREE.GridHelper(10, 20, 0x3f3f46, 0x1f2430);
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(1.2);
    this.axesHelper.position.set(0, 0.002, 0);
    this.scene.add(this.axesHelper);

    this.debugMaterials = new DebugMaterials();

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.loadCalibrationScene();
    this.animate();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos.set(event.clientX, event.clientY);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5 || event.button !== 0 || !this.assetRoot) return;

    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );

    this.raycaster.setFromCamera(ndc, this.camera);
    const pickTarget =
      this.compareMode === 'optimized' && this.optimizedRoot
        ? this.optimizedRoot
        : this.assetRoot;
    const hits = this.raycaster.intersectObject(pickTarget, true);
    const firstVisibleHit = hits.find(
      (hit) => hit.object.visible && hit.object instanceof THREE.Mesh,
    );

    if (firstVisibleHit) {
      const nodeId = firstVisibleHit.object.userData.nodeId as string | undefined;
      this.highlightNode(nodeId ?? null);
      this.onSelectNode?.(nodeId ?? null);
    } else {
      this.highlightNode(null);
      this.onSelectNode?.(null);
    }
  };

  resetToCalibrationScene(): void {
    this.loadCalibrationScene();
  }

  setLoadedAsset(asset: LoadedAsset): void {
    this.setAssetRoot(
      asset.root,
      {
        assetName: asset.assetName,
        sourceFormat: asset.sourceFormat,
        fileSizeBytes: asset.fileSizeBytes,
        missingResources: asset.missingResources,
        convertedLegacyMaterials: asset.convertedLegacyMaterials,
      },
      asset.revokeUrls,
    );
    this.setCameraPreset('frame');
  }

  private loadCalibrationScene(): void {
    const root = new THREE.Group();
    root.name = 'Calibration_Asset';
    root.userData.nodeId = 'node_root';

    const brushedMetalMat = new THREE.MeshStandardMaterial({
      name: 'M_Brushed_Cobalt',
      color: 0x4f7cac,
      metalness: 0.88,
      roughness: 0.24,
    });

    const darkAnodizedMat = new THREE.MeshStandardMaterial({
      name: 'M_Anodized_Base',
      color: 0x222630,
      metalness: 0.65,
      roughness: 0.42,
    });

    const matteCeramicMat = new THREE.MeshStandardMaterial({
      name: 'M_Matte_Ceramic',
      color: 0xe4e4e7,
      metalness: 0.0,
      roughness: 0.82,
    });

    const pedestalGeo = new THREE.CylinderGeometry(1.15, 1.25, 0.16, 48);
    const pedestalMesh = new THREE.Mesh(pedestalGeo, darkAnodizedMat);
    pedestalMesh.name = 'Base_Pedestal';
    pedestalMesh.position.set(0, 0.08, 0);
    pedestalMesh.castShadow = true;
    pedestalMesh.receiveShadow = true;
    pedestalMesh.userData.nodeId = 'node_pedestal';
    root.add(pedestalMesh);

    const coreGeo = new THREE.TorusKnotGeometry(0.55, 0.17, 140, 24);
    const coreMesh = new THREE.Mesh(coreGeo, brushedMetalMat);
    coreMesh.name = 'Core_Mesh';
    coreMesh.position.set(0, 0.96, 0);
    coreMesh.castShadow = true;
    coreMesh.receiveShadow = true;
    coreMesh.userData.nodeId = 'node_core';
    root.add(coreMesh);

    const probeGeo = new THREE.SphereGeometry(0.24, 32, 24);
    const probeMesh = new THREE.Mesh(probeGeo, matteCeramicMat);
    probeMesh.name = 'Matte_Probe';
    probeMesh.position.set(0.75, 0.4, 0.55);
    probeMesh.castShadow = true;
    probeMesh.receiveShadow = true;
    probeMesh.userData.nodeId = 'node_probe';
    root.add(probeMesh);

    this.setAssetRoot(root, {
      assetName: 'Calibration_Asset',
      sourceFormat: 'demo',
      fileSizeBytes: 0,
      missingResources: [],
      convertedLegacyMaterials: 0,
    });
    this.setCameraPreset('frame');
  }

  private setAssetRoot(root: THREE.Group, meta: AssetMeta, cleanup?: () => void): void {
    this.clearCurrentAsset();
    this.assetRoot = root;
    this.lastAssetMeta = meta;
    this.currentAssetCleanup = cleanup ?? null;
    this.scene.add(root);

    root.traverse((obj) => {
      const nodeId = (obj.userData.nodeId as string | undefined) ?? obj.uuid;
      obj.userData.nodeId = nodeId;
      this.nodeMap.set(nodeId, obj);
      if (obj instanceof THREE.Mesh) {
        this.originalMaterials.set(obj, obj.material);
      }
    });

    this.adaptCameraAndShadows(root);
    this.applyShadingMode();
    this.emitSceneReport();
  }

  private emitSceneReport(): void {
    if (!this.assetRoot || !this.lastAssetMeta) return;
    const report = this.buildSceneReport(
      this.assetRoot,
      this.lastAssetMeta,
      this.originalMaterials,
      true,
    );
    this.onSceneReport?.(report);
  }

  private adaptCameraAndShadows(root: THREE.Group): void {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.1);

    this.camera.near = Math.max(0.001, maxDim * 0.005);
    this.camera.far = Math.max(500, maxDim * 80);
    this.camera.updateProjectionMatrix();

    this.controls.minDistance = Math.max(0.02, maxDim * 0.15);
    this.controls.maxDistance = Math.max(60, maxDim * 25);

    const shadowRadius = Math.max(2, maxDim * 1.6);
    this.keyLight.position.set(
      center.x + maxDim * 2.2,
      center.y + maxDim * 3.4,
      center.z + maxDim * 2.5,
    );
    this.keyLight.target.position.copy(center);
    this.keyLight.target.updateMatrixWorld();
    this.keyLight.shadow.camera.near = Math.max(0.05, maxDim * 0.2);
    this.keyLight.shadow.camera.far = Math.max(25, maxDim * 12);
    this.keyLight.shadow.camera.left = -shadowRadius;
    this.keyLight.shadow.camera.right = shadowRadius;
    this.keyLight.shadow.camera.top = shadowRadius;
    this.keyLight.shadow.camera.bottom = -shadowRadius;
    this.keyLight.shadow.camera.updateProjectionMatrix();
  }

  private clearCurrentAsset(): void {
    this.clearOptimizedAsset();
    this.highlightNode(null);
    this.clearWireframeOverlays(this.wireframeOverlays);
    this.debugMaterials.clearClones();

    if (this.assetRoot) {
      disposeObjectTree(this.assetRoot, this.originalMaterials);
      this.scene.remove(this.assetRoot);
      this.assetRoot = null;
    }

    for (const url of this.dynamicTextureUrls) {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }
    this.dynamicTextureUrls.clear();

    this.currentAssetCleanup?.();
    this.currentAssetCleanup = null;
    this.lastAssetMeta = null;
    this.nodeMap.clear();
    this.originalMaterials.clear();
    this.materialRegistry.clear();
    this.textureRegistry.clear();
  }

  private clearWireframeOverlays(map: Map<THREE.Mesh, THREE.LineSegments>): void {
    for (const [mesh, overlay] of map.entries()) {
      mesh.remove(overlay);
      overlay.geometry.dispose();
    }
    map.clear();
  }

  async exportCurrentOriginalGlb(): Promise<ArrayBuffer> {
    if (!this.assetRoot) {
      throw new Error('No hay ningún modelo cargado para optimizar.');
    }

    // Temporarily restore original PBR materials without overlays for export
    this.clearWireframeOverlays(this.wireframeOverlays);
    this.assetRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const orig = this.originalMaterials.get(obj);
        if (orig) obj.material = orig;
      }
    });

    try {
      const exporter = new GLTFExporter();
      const result = await exporter.parseAsync(this.assetRoot, {
        binary: true,
        onlyVisible: false,
      });
      if (result instanceof ArrayBuffer) {
        return result;
      }
      return new TextEncoder().encode(JSON.stringify(result)).buffer;
    } finally {
      this.applyShadingMode();
    }
  }

  async setOptimizedGlbBuffer(buffer: ArrayBuffer): Promise<void> {
    if (this.disposed) return;

    await MeshoptDecoder.ready;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(
      MeshoptDecoder as unknown as Parameters<GLTFLoader['setMeshoptDecoder']>[0],
    );
    const gltf = await loader.parseAsync(buffer.slice(0), '');
    if (this.disposed) return;

    this.disposeOptimizedRootOnly();

    const optRoot = gltf.scene || new THREE.Group();
    optRoot.name = `${this.lastAssetMeta?.assetName ?? 'Asset'}_Optimized`;
    optRoot.visible = false;

    optRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        this.optimizedOriginalMaterials.set(obj, obj.material);
      }
    });

    this.optimizedRoot = optRoot;
    this.scene.add(optRoot);
    this.applyShadingMode();

    const optReport = this.buildSceneReport(
      optRoot,
      {
        assetName: this.lastAssetMeta?.assetName ?? 'Asset',
        sourceFormat: 'glb',
        fileSizeBytes: buffer.byteLength,
        missingResources: [],
        convertedLegacyMaterials: 0,
      },
      this.optimizedOriginalMaterials,
      false,
    );
    this.onOptimizedSceneReport?.(optReport);
  }

  private disposeOptimizedRootOnly(): void {
    this.clearWireframeOverlays(this.optimizedWireOverlays);
    if (this.optimizedRoot) {
      disposeObjectTree(this.optimizedRoot, this.optimizedOriginalMaterials);
      this.scene.remove(this.optimizedRoot);
      this.optimizedRoot = null;
    }
    this.optimizedOriginalMaterials.clear();
  }

  clearOptimizedAsset(): void {
    this.disposeOptimizedRootOnly();
    this.compareMode = 'original';
    if (this.assetRoot) {
      this.assetRoot.visible = true;
    }
    this.onOptimizedSceneReport?.(null);
  }

  setCompareMode(mode: CompareMode): void {
    this.compareMode = mode;
  }

  setSplitRatio(ratio: number): void {
    this.splitRatio = THREE.MathUtils.clamp(ratio, 0.05, 0.95);
  }

  private buildSceneReport(
    root: THREE.Group,
    meta: AssetMeta,
    origMaterialsMap: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
    updateRegistries: boolean,
  ): SceneReport {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    if (updateRegistries) {
      this.materialRegistry.clear();
      this.textureRegistry.clear();
    }

    const materialMap = new Map<string, MaterialInfo>();
    const uniqueTexturesVram = new Map<string, number>();
    let totalVertices = 0;
    let totalTriangles = 0;
    let meshCount = 0;
    let drawCallEstimate = 0;

    const round3 = (v: number) => Math.round(v * 1000) / 1000;

    const extractTextureInfo = (
      tex: THREE.Texture,
      slot: TextureSlot,
      colorSpace: TextureChannelInfo['colorSpace'],
    ): TextureChannelInfo => {
      if (updateRegistries) {
        this.textureRegistry.set(tex.uuid, tex);
      }
      const img = tex.image as { width?: number; height?: number } | undefined;
      const width = typeof img?.width === 'number' && img.width > 0 ? img.width : 0;
      const height = typeof img?.height === 'number' && img.height > 0 ? img.height : 0;
      const estimatedVramBytes =
        width > 0 && height > 0 ? Math.round(width * height * 4 * 1.333) : 0;
      if (!uniqueTexturesVram.has(tex.uuid)) {
        uniqueTexturesVram.set(tex.uuid, estimatedVramBytes);
      }

      return {
        id: tex.uuid,
        slot,
        name: tex.name || `${slot}_texture`,
        width,
        height,
        isPowerOfTwo: width > 0 && height > 0 ? isPowerOfTwo(width) && isPowerOfTwo(height) : true,
        colorSpace,
        estimatedVramBytes,
      };
    };

    const extractMaterialInfo = (mat: THREE.Material): string => {
      const matId = mat.uuid;
      if (!materialMap.has(matId)) {
        if (mat instanceof THREE.MeshStandardMaterial) {
          if (updateRegistries) {
            this.materialRegistry.set(matId, mat);
          }
          const textures: TextureChannelInfo[] = [];
          for (const entry of PBR_TEXTURE_SLOTS) {
            const tex = mat[entry.prop];
            if (tex instanceof THREE.Texture) {
              textures.push(extractTextureInfo(tex, entry.slot, entry.colorSpace));
            }
          }

          const convention = resolveMaterialNormalConvention(mat);

          materialMap.set(matId, {
            id: matId,
            name: mat.name || 'Unnamed_Material',
            baseColorHex: `#${mat.color.getHexString()}`,
            opacity: round3(mat.opacity),
            metallic: round3(mat.metalness),
            roughness: round3(mat.roughness),
            emissiveHex: `#${mat.emissive.getHexString()}`,
            alphaMode: mat.transparent ? 'BLEND' : mat.alphaTest > 0 ? 'MASK' : 'OPAQUE',
            doubleSided: mat.side === THREE.DoubleSide,
            normalConvention: convention,
            textures,
          });
        } else {
          materialMap.set(matId, {
            id: matId,
            name: mat.name || 'Basic_Material',
            baseColorHex: '#cccccc',
            opacity: mat.opacity,
            metallic: 0,
            roughness: 1,
            emissiveHex: '#000000',
            alphaMode: mat.transparent ? 'BLEND' : 'OPAQUE',
            doubleSided: mat.side === THREE.DoubleSide,
            normalConvention: 'opengl',
            textures: [],
          });
        }
      }
      return matId;
    };

    const buildNode = (obj: THREE.Object3D): SceneNodeInfo => {
      let nodeVerts = 0;
      let nodeTris = 0;
      const matIds: string[] = [];
      let attributes: GeometryAttributesInfo | undefined;

      const sx = round3(obj.scale.x);
      const sy = round3(obj.scale.y);
      const sz = round3(obj.scale.z);
      const hasNegativeScale = sx < 0 || sy < 0 || sz < 0;
      const hasNonUniformScale =
        Math.abs(sx - 1) > 0.002 || Math.abs(sy - 1) > 0.002 || Math.abs(sz - 1) > 0.002;

      if (obj instanceof THREE.Mesh) {
        meshCount += 1;
        const geo = obj.geometry;
        const posAttr = geo.getAttribute('position');
        if (posAttr) {
          nodeVerts = posAttr.count;
        }
        const index = geo.getIndex();
        nodeTris = index ? Math.floor(index.count / 3) : Math.floor(nodeVerts / 3);
        totalVertices += nodeVerts;
        totalTriangles += nodeTris;

        attributes = {
          hasNormals: Boolean(geo.getAttribute('normal')),
          hasUV0: Boolean(geo.getAttribute('uv')),
          hasUV1: Boolean(geo.getAttribute('uv1')),
          hasTangents: Boolean(geo.getAttribute('tangent')),
          hasVertexColors: Boolean(geo.getAttribute('color')),
          hasSkinning: Boolean(geo.getAttribute('skinIndex') && geo.getAttribute('skinWeight')),
        };

        const origMats = origMaterialsMap.get(obj) ?? obj.material;
        const mats = Array.isArray(origMats) ? origMats : [origMats];
        drawCallEstimate += Math.max(1, geo.groups.length || mats.length);
        for (const m of mats) {
          if (m) matIds.push(extractMaterialInfo(m));
        }
      }

      const children = obj.children
        .filter((c) => !c.userData.__isWireOverlay)
        .map((c) => buildNode(c));

      return {
        id: (obj.userData.nodeId as string) || obj.uuid,
        name: obj.name || 'Node',
        type: obj instanceof THREE.Mesh ? 'Mesh' : 'Group',
        visible: obj.visible,
        scale: [sx, sy, sz],
        hasNonUniformScale,
        hasNegativeScale,
        vertexCount: nodeVerts,
        triangleCount: nodeTris,
        materialIds: matIds,
        attributes,
        children,
      };
    };

    const rootNode = buildNode(root);
    const materials = Array.from(materialMap.values());
    let textureVramTotal = 0;
    for (const bytes of uniqueTexturesVram.values()) {
      textureVramTotal += bytes;
    }

    const report: SceneReport = {
      assetName: meta.assetName,
      sourceFormat: meta.sourceFormat,
      fileSizeBytes: meta.fileSizeBytes,
      missingResources: meta.missingResources,
      convertedLegacyMaterials: meta.convertedLegacyMaterials,
      totalVertices,
      totalTriangles,
      meshCount,
      drawCallEstimate,
      materialCount: materials.length,
      estimatedVramBytes: totalVertices * 32 + totalTriangles * 12 + textureVramTotal,
      boundingBox: {
        min: [round3(box.min.x), round3(box.min.y), round3(box.min.z)],
        max: [round3(box.max.x), round3(box.max.y), round3(box.max.z)],
        size: [round3(size.x), round3(size.y), round3(size.z)],
        center: [round3(center.x), round3(center.y), round3(center.z)],
      },
      nodes: [rootNode],
      materials,
      issues: [],
    };

    report.issues = runSceneHealthAudit(report, 'godot-4');
    return report;
  }

  private isTextureReferencedElsewhere(tex: THREE.Texture, ignoreMat: THREE.Material): boolean {
    for (const mat of this.materialRegistry.values()) {
      if (mat === ignoreMat) continue;
      const matRecord = mat as unknown as Record<string, unknown>;
      for (const key of TEXTURE_MATERIAL_KEYS) {
        if (matRecord[key] === tex) return true;
      }
    }
    return false;
  }

  updateMaterial(materialId: string, patch: MaterialPatch): void {
    const mat = this.materialRegistry.get(materialId);
    if (!mat) return;

    if (patch.baseColorHex !== undefined) {
      mat.color.set(patch.baseColorHex);
    }
    if (patch.metallic !== undefined) {
      mat.metalness = THREE.MathUtils.clamp(patch.metallic, 0, 1);
    }
    if (patch.roughness !== undefined) {
      mat.roughness = THREE.MathUtils.clamp(patch.roughness, 0, 1);
    }
    if (patch.emissiveHex !== undefined) {
      mat.emissive.set(patch.emissiveHex);
    }
    if (patch.opacity !== undefined) {
      mat.opacity = THREE.MathUtils.clamp(patch.opacity, 0, 1);
    }
    if (patch.alphaMode !== undefined) {
      if (patch.alphaMode === 'OPAQUE') {
        mat.transparent = false;
        mat.alphaTest = 0;
      } else if (patch.alphaMode === 'MASK') {
        mat.transparent = false;
        mat.alphaTest = 0.5;
      } else {
        mat.transparent = true;
        mat.alphaTest = 0;
      }
    }
    if (patch.doubleSided !== undefined) {
      mat.side = patch.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    }
    if (patch.normalConvention !== undefined) {
      applyMaterialNormalConvention(mat, patch.normalConvention);
    }

    mat.needsUpdate = true;
    if (this.currentShadingMode !== 'lit') {
      this.applyShadingMode();
    }
    this.emitSceneReport();
  }

  async replaceMaterialTexture(
    materialId: string,
    slot: TextureSlot,
    file: File,
  ): Promise<void> {
    const mat = this.materialRegistry.get(materialId);
    if (!mat) return;

    const url = URL.createObjectURL(file);
    this.dynamicTextureUrls.add(url);

    try {
      const loader = new THREE.TextureLoader();
      const newTex = await loader.loadAsync(url);
      newTex.name = file.name;
      newTex.colorSpace =
        slot === 'baseColor' || slot === 'emissive' ? THREE.SRGBColorSpace : THREE.NoColorSpace;

      const prop = SLOT_TO_PROP[slot];
      const prevTex = mat[prop];
      if (prevTex) {
        newTex.flipY = prevTex.flipY;
      } else if (
        this.lastAssetMeta?.sourceFormat === 'glb' ||
        this.lastAssetMeta?.sourceFormat === 'gltf'
      ) {
        newTex.flipY = false;
      }
      newTex.needsUpdate = true;

      mat[prop] = newTex;
      if (slot === 'baseColor' && mat.color.getHex() === 0x000000) {
        mat.color.setHex(0xffffff);
      }
      mat.needsUpdate = true;

      if (prevTex && !this.isTextureReferencedElsewhere(prevTex, mat)) {
        prevTex.dispose();
      }

      if (this.currentShadingMode !== 'lit') {
        this.applyShadingMode();
      }
      this.emitSceneReport();
    } finally {
      URL.revokeObjectURL(url);
      this.dynamicTextureUrls.delete(url);
    }
  }

  removeMaterialTexture(materialId: string, slot: TextureSlot): void {
    const mat = this.materialRegistry.get(materialId);
    if (!mat) return;

    const prop = SLOT_TO_PROP[slot];
    const prevTex = mat[prop];
    if (!prevTex) return;

    mat[prop] = null;
    mat.needsUpdate = true;

    if (!this.isTextureReferencedElsewhere(prevTex, mat)) {
      prevTex.dispose();
    }

    if (this.currentShadingMode !== 'lit') {
      this.applyShadingMode();
    }
    this.emitSceneReport();
  }

  getTextureImage(textureId: string): TexImageSource | null {
    const tex = this.textureRegistry.get(textureId);
    return (tex?.image as TexImageSource | undefined) ?? null;
  }

  setShadingMode(mode: ShadingMode): void {
    this.currentShadingMode = mode;
    this.applyShadingMode();
  }

  private applyShadingToGroup(
    root: THREE.Group | null,
    origMap: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
    overlayMap: Map<THREE.Mesh, THREE.LineSegments>,
  ): void {
    if (!root) return;
    this.clearWireframeOverlays(overlayMap);

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const orig = origMap.get(obj);
      if (!orig) return;

      const hasUv1 = Boolean(obj.geometry.getAttribute('uv1'));

      if (Array.isArray(orig)) {
        obj.material = orig.map((m) =>
          this.debugMaterials.getDiagnosticMaterial(this.currentShadingMode, m, hasUv1),
        );
      } else {
        obj.material = this.debugMaterials.getDiagnosticMaterial(
          this.currentShadingMode,
          orig,
          hasUv1,
        );
      }

      if (this.currentShadingMode === 'wireframe-overlay') {
        const wireGeo = new THREE.WireframeGeometry(obj.geometry);
        const wireLines = new THREE.LineSegments(wireGeo, this.debugMaterials.overlayLineMaterial);
        wireLines.userData.__isWireOverlay = true;
        wireLines.raycast = () => undefined;
        obj.add(wireLines);
        overlayMap.set(obj, wireLines);
      }
    });
  }

  private applyShadingMode(): void {
    this.debugMaterials.clearClones();
    this.applyShadingToGroup(this.assetRoot, this.originalMaterials, this.wireframeOverlays);
    this.applyShadingToGroup(
      this.optimizedRoot,
      this.optimizedOriginalMaterials,
      this.optimizedWireOverlays,
    );
  }

  setEnvironmentPreset(preset: EnvironmentPreset): void {
    const prevTarget = this.envRenderTarget;
    this.envRenderTarget = buildEnvironmentTexture(this.pmremGenerator, preset);
    this.scene.environment = this.envRenderTarget.texture;
    prevTarget.dispose();

    const presetInfo = ENVIRONMENT_PRESETS.find((p) => p.id === preset);
    if (presetInfo) {
      this.scene.background = new THREE.Color(presetInfo.backgroundHex);
    }
  }

  setEnvironmentRotation(degrees: number): void {
    this.scene.environmentRotation.y = THREE.MathUtils.degToRad(degrees);
  }

  setExposure(exposure: number): void {
    this.renderer.toneMappingExposure = exposure;
  }

  setShadowsEnabled(enabled: boolean): void {
    this.renderer.shadowMap.enabled = enabled;
    this.keyLight.castShadow = enabled;
    this.renderer.shadowMap.needsUpdate = true;
  }

  setGridVisible(visible: boolean): void {
    this.gridHelper.visible = visible;
  }

  setAxesVisible(visible: boolean): void {
    this.axesHelper.visible = visible;
  }

  setNodeVisible(nodeId: string, visible: boolean): void {
    const node = this.nodeMap.get(nodeId);
    if (node) {
      node.visible = visible;
    }
  }

  highlightNode(nodeId: string | null): void {
    if (this.selectionHelper) {
      this.scene.remove(this.selectionHelper);
      this.selectionHelper.dispose();
      this.selectionHelper = null;
    }

    if (!nodeId) return;
    const node = this.nodeMap.get(nodeId);
    if (!node || !node.visible) return;

    this.selectionHelper = new THREE.BoxHelper(node, 0x6366f1);
    this.scene.add(this.selectionHelper);
  }

  frameNode(nodeId: string): void {
    const node = this.nodeMap.get(nodeId);
    if (!node) return;

    node.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(node);
    if (box.isEmpty()) return;

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z, 0.15);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.55;

    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    if (dir.lengthSq() < 1e-5) {
      dir.set(0.7, 0.5, 0.8);
    }
    dir.normalize();

    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.lookAt(center);
    this.controls.update();
  }

  setCameraPreset(preset: CameraPreset): void {
    if (!this.assetRoot) return;
    const box = new THREE.Box3().setFromObject(this.assetRoot);
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z, 0.25);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.45;

    this.controls.target.copy(center);

    switch (preset) {
      case 'front':
        this.camera.position.set(center.x, center.y, center.z + distance);
        break;
      case 'right':
        this.camera.position.set(center.x + distance, center.y, center.z);
        break;
      case 'top':
        this.camera.position.set(center.x, center.y + distance, center.z + 0.001);
        break;
      case 'perspective':
      case 'frame':
      default:
        this.camera.position.set(
          center.x + distance * 0.72,
          center.y + distance * 0.48,
          center.z + distance * 0.82,
        );
        break;
    }

    this.camera.lookAt(center);
    this.controls.update();
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.animationFrameId = requestAnimationFrame(this.animate);

    this.controls.update();
    if (this.selectionHelper) {
      this.selectionHelper.update();
    }

    if (this.compareMode === 'split' && this.assetRoot && this.optimizedRoot) {
      const w = Math.max(this.container.clientWidth, 1);
      const h = Math.max(this.container.clientHeight, 1);
      const splitX = Math.round(w * this.splitRatio);

      this.renderer.setScissorTest(true);

      if (splitX > 0) {
        this.assetRoot.visible = true;
        this.optimizedRoot.visible = false;
        this.renderer.setScissor(0, 0, splitX, h);
        this.renderer.render(this.scene, this.camera);
      }

      if (w - splitX > 0) {
        this.assetRoot.visible = false;
        this.optimizedRoot.visible = true;
        this.renderer.setScissor(splitX, 0, w - splitX, h);
        this.renderer.render(this.scene, this.camera);
      }

      this.renderer.setScissorTest(false);
      this.assetRoot.visible = true;
      this.optimizedRoot.visible = false;
    } else if (this.compareMode === 'optimized' && this.optimizedRoot) {
      if (this.assetRoot) this.assetRoot.visible = false;
      this.optimizedRoot.visible = true;
      this.renderer.render(this.scene, this.camera);
    } else {
      if (this.assetRoot) this.assetRoot.visible = true;
      if (this.optimizedRoot) this.optimizedRoot.visible = false;
      this.renderer.render(this.scene, this.camera);
    }

    this.frameCount += 1;
    const now = performance.now();
    const elapsed = now - this.lastFpsTime;
    if (elapsed >= 500) {
      const fps = Math.round((this.frameCount * 1000) / elapsed);
      this.frameCount = 0;
      this.lastFpsTime = now;
      this.onFpsUpdate?.(fps);
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);

    this.clearCurrentAsset();
    this.debugMaterials.dispose();
    this.gridHelper.dispose();
    this.axesHelper.dispose();

    this.envRenderTarget.dispose();
    this.pmremGenerator.dispose();
    this.controls.dispose();
    this.renderer.dispose();

    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
