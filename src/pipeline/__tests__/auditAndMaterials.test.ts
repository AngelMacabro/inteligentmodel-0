import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DebugMaterials } from '@/engine/DebugMaterials';
import {
  applyMaterialNormalConvention,
  resolveMaterialNormalConvention,
} from '@/engine/ViewportEngine';
import { runSceneHealthAudit } from '@/pipeline/audit';
import type { SceneReport, ShadingMode } from '@/types/scene';

function makeBaseReport(overrides: Partial<SceneReport> = {}): SceneReport {
  return {
    assetName: 'Hero_Crate',
    sourceFormat: 'glb',
    fileSizeBytes: 256_000,
    missingResources: [],
    convertedLegacyMaterials: 0,
    totalVertices: 1200,
    totalTriangles: 800,
    meshCount: 1,
    drawCallEstimate: 1,
    materialCount: 1,
    estimatedVramBytes: 1_000_000,
    boundingBox: {
      min: [-1, 0, -1],
      max: [1, 2, 1],
      size: [2, 2, 2],
      center: [0, 1, 0],
    },
    nodes: [
      {
        id: 'n_root',
        name: 'Root',
        type: 'Group',
        visible: true,
        scale: [1, 1, 1],
        hasNonUniformScale: false,
        hasNegativeScale: false,
        vertexCount: 0,
        triangleCount: 0,
        materialIds: [],
        children: [
          {
            id: 'n_mesh',
            name: 'Crate_Mesh',
            type: 'Mesh',
            visible: true,
            scale: [1, 1, 1],
            hasNonUniformScale: false,
            hasNegativeScale: false,
            vertexCount: 1200,
            triangleCount: 800,
            materialIds: ['m1'],
            attributes: {
              hasNormals: true,
              hasUV0: true,
              hasUV1: false,
              hasTangents: true,
              hasVertexColors: false,
              hasSkinning: false,
            },
            children: [],
          },
        ],
      },
    ],
    materials: [
      {
        id: 'm1',
        name: 'M_Crate',
        baseColorHex: '#aa8866',
        opacity: 1,
        metallic: 0.1,
        roughness: 0.7,
        emissiveHex: '#000000',
        alphaMode: 'OPAQUE',
        doubleSided: false,
        normalConvention: 'opengl',
        textures: [],
      },
    ],
    issues: [],
    ...overrides,
  };
}

describe('Fase 2 Health Audit & DebugMaterials', () => {
  it('detecta recursos faltantes, escala negativa/no uniforme, falta de UV0 y tangentes', () => {
    const report = makeBaseReport({
      missingResources: ['diffuse.png'],
      nodes: [
        {
          id: 'n_neg',
          name: 'Flipped_Door',
          type: 'Mesh',
          visible: true,
          scale: [-1, 1, 1],
          hasNonUniformScale: true,
          hasNegativeScale: true,
          vertexCount: 100,
          triangleCount: 50,
          materialIds: ['m1'],
          attributes: {
            hasNormals: true,
            hasUV0: false,
            hasUV1: false,
            hasTangents: false,
            hasVertexColors: false,
            hasSkinning: false,
          },
          children: [],
        },
        {
          id: 'n_scaled',
          name: 'Stretched_Beam',
          type: 'Mesh',
          visible: true,
          scale: [2, 1, 1],
          hasNonUniformScale: true,
          hasNegativeScale: false,
          vertexCount: 100,
          triangleCount: 50,
          materialIds: ['m1'],
          attributes: {
            hasNormals: true,
            hasUV0: true,
            hasUV1: false,
            hasTangents: true,
            hasVertexColors: false,
            hasSkinning: false,
          },
          children: [],
        },
      ],
      materials: [
        {
          id: 'm1',
          name: 'M_Door',
          baseColorHex: '#ffffff',
          opacity: 1,
          metallic: 0,
          roughness: 0.5,
          emissiveHex: '#000000',
          alphaMode: 'OPAQUE',
          doubleSided: false,
          normalConvention: 'opengl',
          textures: [
            {
              id: 't_norm',
              slot: 'normal',
              name: 'door_n.png',
              width: 1024,
              height: 1024,
              isPowerOfTwo: true,
              colorSpace: 'linear',
              estimatedVramBytes: 4 * 1024 * 1024,
            },
          ],
        },
      ],
    });

    const issues = runSceneHealthAudit(report, 'godot-4');
    const ids = issues.map((i) => i.id);

    expect(ids).toContain('missing_resources');
    expect(ids).toContain('negative_scale_n_neg');
    expect(ids).toContain('non_uniform_scale');
    expect(ids).toContain('missing_uv0');
    expect(ids).toContain('missing_tangents');
  });

  it('detecta texturas Non-POT, >2K, materiales duplicados y reglas por motor (Godot/Unity/Unreal)', () => {
    const report = makeBaseReport({
      materials: [
        {
          id: 'm1',
          name: 'M_Wall_A',
          baseColorHex: '#cccccc',
          opacity: 1,
          metallic: 0,
          roughness: 0.6,
          emissiveHex: '#000000',
          alphaMode: 'OPAQUE',
          doubleSided: false,
          normalConvention: 'opengl',
          textures: [
            {
              id: 't1',
              slot: 'normal',
              name: 'wall_n.png',
              width: 3000,
              height: 3000,
              isPowerOfTwo: false,
              colorSpace: 'linear',
              estimatedVramBytes: 48_000_000,
            },
            {
              id: 't2',
              slot: 'roughness',
              name: 'wall_r.png',
              width: 1024,
              height: 1024,
              isPowerOfTwo: true,
              colorSpace: 'linear',
              estimatedVramBytes: 5_000_000,
            },
          ],
        },
        {
          id: 'm2',
          name: 'M_Flat_1',
          baseColorHex: '#555555',
          opacity: 1,
          metallic: 0.2,
          roughness: 0.5,
          emissiveHex: '#000000',
          alphaMode: 'OPAQUE',
          doubleSided: false,
          normalConvention: 'opengl',
          textures: [],
        },
        {
          id: 'm3',
          name: 'M_Flat_2',
          baseColorHex: '#555555',
          opacity: 1,
          metallic: 0.2,
          roughness: 0.5,
          emissiveHex: '#000000',
          alphaMode: 'OPAQUE',
          doubleSided: false,
          normalConvention: 'opengl',
          textures: [],
        },
      ],
    });

    const unrealIssues = runSceneHealthAudit(report, 'unreal-5');
    expect(unrealIssues.some((i) => i.id === 'non_pot_textures')).toBe(true);
    expect(unrealIssues.some((i) => i.id === 'oversized_textures')).toBe(true);
    expect(unrealIssues.some((i) => i.id === 'duplicate_materials')).toBe(true);
    expect(unrealIssues.some((i) => i.id === 'normal_conv_unreal_m1')).toBe(true);

    const unityIssues = runSceneHealthAudit(report, 'unity-urp');
    expect(unityIssues.some((i) => i.id === 'unity_smoothness_packing_unity-urp')).toBe(true);

    // Si el material ya está en DirectX y se audita para Godot, debe advertir
    const dxReport = makeBaseReport({
      materials: [
        {
          ...report.materials[0],
          normalConvention: 'directx',
        },
      ],
    });
    const godotIssues = runSceneHealthAudit(dxReport, 'godot-4');
    expect(godotIssues.some((i) => i.id === 'normal_conv_gl_m1' && i.severity === 'warning')).toBe(
      true,
    );
  });

  it('genera materiales de diagnóstico válidos para todos los ShadingMode en DebugMaterials', () => {
    const debug = new DebugMaterials();
    const original = new THREE.MeshStandardMaterial({
      name: 'Orig',
      color: 0x336699,
      metalness: 0.7,
      roughness: 0.3,
    });

    const modes: ShadingMode[] = [
      'lit',
      'clay',
      'wireframe',
      'wireframe-overlay',
      'albedo',
      'normal',
      'roughness',
      'metallic',
      'ao',
      'uv-checker',
      'face-orientation',
    ];

    for (const mode of modes) {
      const mat = debug.getDiagnosticMaterial(mode, original, false);
      expect(mat).toBeInstanceOf(THREE.Material);
    }

    debug.clearClones();
    debug.dispose();
    original.dispose();
  });

  it('no marca normalScale.y negativo interno de GLTFLoader como DirectX y preserva el signo base al alternar', () => {
    // Simula un MeshStandardMaterial de GLTFLoader sobre malla sin tangentes (normalScale.y = -1)
    const mat = new THREE.MeshStandardMaterial({
      name: 'knife_low_Material',
      normalScale: new THREE.Vector2(1, -1),
    });

    expect(resolveMaterialNormalConvention(mat)).toBe('opengl');
    expect(mat.userData.baseNormalScaleY).toBe(-1);

    // Al cambiar manualmente a DirectX para previsualizar, invierte respecto a baseNormalScaleY (-1 -> +1)
    applyMaterialNormalConvention(mat, 'directx');
    expect(resolveMaterialNormalConvention(mat)).toBe('directx');
    expect(mat.normalScale.y).toBe(1);

    // Al volver a OpenGL, restaura -1
    applyMaterialNormalConvention(mat, 'opengl');
    expect(resolveMaterialNormalConvention(mat)).toBe('opengl');
    expect(mat.normalScale.y).toBe(-1);

    mat.dispose();
  });
});
