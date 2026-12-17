import * as THREE from 'three';
import { MeshoptDecoder } from 'meshoptimizer';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  buildVirtualBundle,
  type ModelFormat,
  type VirtualAssetBundle,
  type VirtualInputFile,
} from '@/engine/loaders/fileResolver';

export interface LoadedAsset {
  root: THREE.Group;
  assetName: string;
  sourceFormat: ModelFormat;
  fileSizeBytes: number;
  missingResources: string[];
  convertedLegacyMaterials: number;
  originalGlbBuffer?: ArrayBuffer;
  revokeUrls: () => void;
}

export function convertLegacyMaterialToPBR(mat: THREE.Material): {
  material: THREE.Material;
  converted: boolean;
} {
  if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
    return { material: mat, converted: false };
  }

  if (mat instanceof THREE.MeshPhongMaterial) {
    const roughness = THREE.MathUtils.clamp(1 - Math.sqrt(Math.max(mat.shininess, 0) / 100), 0.15, 0.95);
    const pbr = new THREE.MeshStandardMaterial({
      name: mat.name || 'M_Converted_Phong',
      color: mat.color.clone(),
      map: mat.map,
      normalMap: mat.normalMap,
      normalScale: mat.normalScale.clone(),
      emissive: mat.emissive.clone(),
      emissiveMap: mat.emissiveMap,
      emissiveIntensity: mat.emissiveIntensity,
      aoMap: mat.aoMap,
      aoMapIntensity: mat.aoMapIntensity,
      alphaMap: mat.alphaMap,
      bumpMap: mat.bumpMap,
      bumpScale: mat.bumpScale,
      displacementMap: mat.displacementMap,
      displacementScale: mat.displacementScale,
      opacity: mat.opacity,
      transparent: mat.transparent,
      alphaTest: mat.alphaTest,
      side: mat.side,
      vertexColors: mat.vertexColors,
      metalness: 0.05,
      roughness,
    });
    mat.dispose();
    return { material: pbr, converted: true };
  }

  if (mat instanceof THREE.MeshLambertMaterial) {
    const pbr = new THREE.MeshStandardMaterial({
      name: mat.name || 'M_Converted_Lambert',
      color: mat.color.clone(),
      map: mat.map,
      emissive: mat.emissive.clone(),
      emissiveMap: mat.emissiveMap,
      emissiveIntensity: mat.emissiveIntensity,
      aoMap: mat.aoMap,
      aoMapIntensity: mat.aoMapIntensity,
      alphaMap: mat.alphaMap,
      opacity: mat.opacity,
      transparent: mat.transparent,
      alphaTest: mat.alphaTest,
      side: mat.side,
      vertexColors: mat.vertexColors,
      metalness: 0.0,
      roughness: 0.85,
    });
    mat.dispose();
    return { material: pbr, converted: true };
  }

  const fallback = new THREE.MeshStandardMaterial({
    name: mat.name || 'M_Converted_Standard',
    color: 0xcbd5e1,
    opacity: mat.opacity,
    transparent: mat.transparent,
    alphaTest: mat.alphaTest,
    side: mat.side,
    vertexColors: mat.vertexColors,
    metalness: 0.05,
    roughness: 0.65,
  });
  mat.dispose();
  return { material: fallback, converted: true };
}

function normalizeSceneHierarchy(root: THREE.Object3D, assetName: string): {
  group: THREE.Group;
  convertedLegacyMaterials: number;
} {
  let group: THREE.Group;
  if (root instanceof THREE.Group) {
    group = root;
  } else {
    group = new THREE.Group();
    group.add(root);
  }
  if (!group.name) {
    group.name = assetName;
  }

  let convertedLegacyMaterials = 0;
  const convertedCache = new Map<THREE.Material, THREE.Material>();

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => {
        const cached = convertedCache.get(m);
        if (cached) return cached;
        const result = convertLegacyMaterialToPBR(m);
        if (result.converted) convertedLegacyMaterials += 1;
        convertedCache.set(m, result.material);
        return result.material;
      });
    } else if (obj.material) {
      const cached = convertedCache.get(obj.material);
      if (cached) {
        obj.material = cached;
      } else {
        const result = convertLegacyMaterialToPBR(obj.material);
        if (result.converted) convertedLegacyMaterials += 1;
        convertedCache.set(obj.material, result.material);
        obj.material = result.material;
      }
    }
  });

  return { group, convertedLegacyMaterials };
}

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(0, idx) : name;
}

function findMatchingMtl(bundle: VirtualAssetBundle, objText: string): VirtualInputFile | undefined {
  const match = objText.match(/^\s*mtllib\s+(.+)$/im);
  if (match?.[1]) {
    const resolved = bundle.resolveResource(match[1].trim());
    if (resolved) return resolved;
  }
  const stem = stripExtension(bundle.primaryFile.name).toLowerCase();
  return bundle.filesByBasename.get(`${stem}.mtl`);
}

export async function loadModelBundle(
  inputs: VirtualInputFile[],
  onStage?: (stage: string) => void,
): Promise<LoadedAsset> {
  onStage?.('Desempaquetando archivos...');
  const bundle = await buildVirtualBundle(inputs);
  const assetName = stripExtension(bundle.primaryFile.name) || 'Imported_Model';
  const manager = bundle.createLoadingManager();
  const primaryUrl = bundle.getBlobUrl(bundle.primaryFile);

  onStage?.(`Cargando ${bundle.primaryFormat.toUpperCase()}...`);

  try {
    let rawObject: THREE.Object3D;
    let originalGlbBuffer: ArrayBuffer | undefined;

    if (bundle.primaryFormat === 'glb' || bundle.primaryFormat === 'gltf') {
      await MeshoptDecoder.ready;
      const gltfLoader = new GLTFLoader(manager);
      gltfLoader.setMeshoptDecoder(MeshoptDecoder as unknown as Parameters<GLTFLoader['setMeshoptDecoder']>[0]);

      if (bundle.primaryFormat === 'glb') {
        originalGlbBuffer = await bundle.primaryFile.file.arrayBuffer();
      }
      const gltf = await gltfLoader.loadAsync(primaryUrl);
      rawObject = gltf.scene || new THREE.Group();
    } else if (bundle.primaryFormat === 'fbx') {
      const fbxLoader = new FBXLoader(manager);
      rawObject = await fbxLoader.loadAsync(primaryUrl);
    } else if (bundle.primaryFormat === 'obj') {
      const objText = await bundle.primaryFile.file.text();
      const objLoader = new OBJLoader(manager);
      const mtlFile = findMatchingMtl(bundle, objText);
      if (mtlFile) {
        const mtlText = await mtlFile.file.text();
        const mtlLoader = new MTLLoader(manager);
        const materials = mtlLoader.parse(mtlText, '');
        materials.preload();
        objLoader.setMaterials(materials);
      }
      rawObject = objLoader.parse(objText);
    } else {
      const stlLoader = new STLLoader(manager);
      const stlBuffer = await bundle.primaryFile.file.arrayBuffer();
      const geometry = stlLoader.parse(stlBuffer);
      if (!geometry.getAttribute('normal')) {
        geometry.computeVertexNormals();
      }
      const mat = new THREE.MeshStandardMaterial({
        name: 'M_STL_Default',
        color: 0xcbd5e1,
        metalness: 0.15,
        roughness: 0.55,
      });
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.name = assetName;
      const group = new THREE.Group();
      group.name = assetName;
      group.add(mesh);
      rawObject = group;
    }

    onStage?.('Normalizando materiales PBR...');
    const { group, convertedLegacyMaterials } = normalizeSceneHierarchy(rawObject, assetName);

    return {
      root: group,
      assetName,
      sourceFormat: bundle.primaryFormat,
      fileSizeBytes: bundle.totalBytes,
      missingResources: [...bundle.missingResources],
      convertedLegacyMaterials,
      originalGlbBuffer,
      revokeUrls: bundle.revokeAll,
    };
  } catch (error) {
    bundle.revokeAll();
    throw error;
  }
}

export async function normalizeObjectToGlbBuffer(
  root: THREE.Object3D,
  originalGlbBuffer?: ArrayBuffer,
): Promise<ArrayBuffer> {
  if (originalGlbBuffer) {
    return originalGlbBuffer.slice(0);
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(root, { binary: true });
  if (result instanceof ArrayBuffer) {
    return result;
  }
  const json = JSON.stringify(result);
  return new TextEncoder().encode(json).buffer;
}
