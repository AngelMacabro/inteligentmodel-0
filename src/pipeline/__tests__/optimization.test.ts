import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { describe, expect, it } from 'vitest';
import {
  computeDocumentStats,
  generateLodChain,
  optimizeDocumentGeometry,
} from '@/pipeline/geometry';
import {
  computeTargetTextureDimensions,
  invertNormalMapGreenChannel,
  packOrmChannels,
  packUnityMaskMap,
  packUnityMetallicSmoothness,
} from '@/pipeline/textures';
import { OPTIMIZATION_PRESETS } from '@/store/useEditorStore';

function buildHighPolyGridDocument(): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Scene');

  const gridN = 16; // 16x16 quads = 512 triangles
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let z = 0; z <= gridN; z++) {
    for (let x = 0; x <= gridN; x++) {
      const px = x / gridN - 0.5;
      const pz = z / gridN - 0.5;
      const py = Math.sin(px * Math.PI * 2) * 0.15;
      positions.push(px, py, pz);
      uvs.push(x / gridN, z / gridN);
    }
  }

  for (let z = 0; z < gridN; z++) {
    for (let x = 0; x < gridN; x++) {
      const i0 = z * (gridN + 1) + x;
      const i1 = i0 + 1;
      const i2 = i0 + (gridN + 1);
      const i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const posAcc = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array(positions))
    .setBuffer(buffer);
  const uvAcc = doc
    .createAccessor()
    .setType('VEC2')
    .setArray(new Float32Array(uvs))
    .setBuffer(buffer);
  const idxAcc = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array(indices))
    .setBuffer(buffer);

  const matA = doc
    .createMaterial('M_Duplicate')
    .setBaseColorFactor([0.8, 0.2, 0.2, 1])
    .setMetallicFactor(0.5)
    .setRoughnessFactor(0.4);
  const matB = doc
    .createMaterial('M_Duplicate_Copy')
    .setBaseColorFactor([0.8, 0.2, 0.2, 1])
    .setMetallicFactor(0.5)
    .setRoughnessFactor(0.4);

  const primA = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(matA);

  const primB = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(matB);

  const meshA = doc.createMesh('Grid_A').addPrimitive(primA);
  const meshB = doc.createMesh('Grid_B').addPrimitive(primB);

  const nodeA = doc.createNode('Node_A').setMesh(meshA).setScale([2, 2, 2]);
  const nodeB = doc
    .createNode('Node_B')
    .setMesh(meshB)
    .setTranslation([2, 0, 0])
    .setScale([1.5, 1.5, 1.5]);

  scene.addChild(nodeA).addChild(nodeB);
  return doc;
}

describe('Fase 3 Optimization Pipeline (Textures, Geometry & LODs)', () => {
  it('calcula dimensiones de textura respetando maxSize y potencia de dos (POT)', () => {
    expect(computeTargetTextureDimensions(4096, 2048, 1024, true)).toEqual({
      width: 1024,
      height: 512,
      changed: true,
    });
    expect(computeTargetTextureDimensions(1920, 1080, 2048, true)).toEqual({
      width: 2048,
      height: 1024,
      changed: true,
    });
    expect(computeTargetTextureDimensions(1024, 1024, 2048, true)).toEqual({
      width: 1024,
      height: 1024,
      changed: false,
    });
  });

  it('invierte canal Y en Normal Maps y empaqueta ORM / Unity Mask / Metallic-Smoothness', () => {
    const normalRgba = new Uint8ClampedArray([128, 200, 255, 255]);
    const flipped = invertNormalMapGreenChannel(normalRgba);
    expect(Array.from(flipped)).toEqual([128, 55, 255, 255]);

    const ao = new Uint8ClampedArray([180, 180, 180, 255]);
    const rough = new Uint8ClampedArray([0, 64, 0, 255]);
    const metal = new Uint8ClampedArray([0, 0, 220, 255]);

    const orm = packOrmChannels(ao, rough, metal, 1, 1);
    expect(Array.from(orm)).toEqual([180, 64, 220, 255]);

    const mask = packUnityMaskMap(metal, ao, rough, 1, 1);
    expect(Array.from(mask)).toEqual([220, 180, 0, 191]); // 255 - 64 = 191

    const ms = packUnityMetallicSmoothness(metal, rough, 1, 1);
    expect(Array.from(ms)).toEqual([220, 220, 220, 191]);
  });

  it('optimiza geometría con glTF-Transform + Meshopt WASM (freeze, dedup, simplify, prune)', async () => {
    const doc = buildHighPolyGridDocument();
    const before = computeDocumentStats(doc, 10_000);
    expect(before.triangles).toBe(1024);
    expect(before.materials).toBe(2);

    const steps = await optimizeDocumentGeometry(doc, {
      ...OPTIMIZATION_PRESETS['mobile-vr'],
      joinMeshes: false,
      simplifyRatio: 0.4,
    });

    const after = computeDocumentStats(doc, 4_000);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(after.triangles).toBeLessThan(before.triangles);
    expect(after.materials).toBe(1); // dedup merged M_Duplicate_Copy

    for (const node of doc.getRoot().listNodes()) {
      expect(node.getScale()).toEqual([1, 1, 1]);
    }
  });

  it('genera cadena LOD0/LOD1/LOD2 con conteos poligonales decrecientes', async () => {
    const doc = buildHighPolyGridDocument();
    const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
    const lods = await generateLodChain(doc, io, [1.0, 0.5, 0.2]);

    expect(lods).toHaveLength(3);
    expect(lods[0].name).toBe('LOD0');
    expect(lods[1].name).toBe('LOD1');
    expect(lods[2].name).toBe('LOD2');
    expect(lods[0].glbBuffer.byteLength).toBeGreaterThan(0);
    expect(lods[0].triangles).toBeGreaterThanOrEqual(lods[1].triangles);
    expect(lods[1].triangles).toBeGreaterThanOrEqual(lods[2].triangles);
  });

  it('congela escalas en nodos contenedores y clona mallas compartidas de forma segura', async () => {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const scene = doc.createScene('Scene');

    const posAcc = doc
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]))
      .setBuffer(buffer);
    const idxAcc = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Uint16Array([0, 1, 2]))
      .setBuffer(buffer);

    const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc);
    const sharedMesh = doc.createMesh('Shared_Knife_Mesh').addPrimitive(prim);

    const container = doc
      .createNode('knife_container')
      .setScale([1, 0.475, 1])
      .addChild(doc.createNode('knife_low_final').setMesh(sharedMesh).setScale([2, 1, 1]));

    const sibling = doc.createNode('knife_sibling').setMesh(sharedMesh).setScale([1, 3, 1]);

    scene.addChild(container).addChild(sibling);

    await optimizeDocumentGeometry(doc, {
      ...OPTIMIZATION_PRESETS['desktop-console'],
      weldVertices: false,
      deduplicateResources: false,
      pruneOrphans: false,
      joinMeshes: false,
      simplifyRatio: 1.0,
      freezeTransforms: true,
    });

    for (const node of doc.getRoot().listNodes()) {
      const [sx, sy, sz] = node.getScale();
      expect(sx).toBeCloseTo(1, 5);
      expect(sy).toBeCloseTo(1, 5);
      expect(sz).toBeCloseTo(1, 5);
    }

    const knifeNode = doc.getRoot().listNodes().find((n) => n.getName() === 'knife_low_final');
    const siblingNode = doc.getRoot().listNodes().find((n) => n.getName() === 'knife_sibling');
    expect(knifeNode?.getMesh()).not.toBe(siblingNode?.getMesh());

    const knifeBounds = getBounds(knifeNode!);
    const siblingBounds = getBounds(siblingNode!);
    // knife_low_final had Y scaled by 0.475 * 1 * 2 = 0.95; sibling had Y scaled by 2 * 3 = 6
    expect(knifeBounds.max[1]).toBeCloseTo(0.95, 3);
    expect(siblingBounds.max[1]).toBeCloseTo(6.0, 3);
  });

  it('normaliza el tamaño máximo en metros y lo hornea en la geometría', async () => {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const scene = doc.createScene('Scene');

    const posAcc = doc
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array([0, 0, 0, 10, 0, 0, 0, 2, 0]))
      .setBuffer(buffer);
    const idxAcc = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Uint16Array([0, 1, 2]))
      .setBuffer(buffer);
    const prim = doc.createPrimitive().setAttribute('POSITION', posAcc).setIndices(idxAcc);
    const mesh = doc.createMesh('Long_Knife').addPrimitive(prim);
    scene.addChild(doc.createNode('Knife_Node').setMesh(mesh));

    const steps = await optimizeDocumentGeometry(doc, {
      ...OPTIMIZATION_PRESETS['desktop-console'],
      weldVertices: false,
      deduplicateResources: false,
      pruneOrphans: false,
      joinMeshes: false,
      simplifyRatio: 1.0,
      targetMaxSizeMeters: 0.5,
      freezeTransforms: true,
    });

    expect(steps).toContain('Escala normalizada (0.5 m)');
    const bounds = getBounds(scene);
    const maxDim = Math.max(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
    );
    expect(maxDim).toBeCloseTo(0.5, 4);
    expect(doc.getRoot().listNodes()[0].getScale()).toEqual([1, 1, 1]);
  });
});
