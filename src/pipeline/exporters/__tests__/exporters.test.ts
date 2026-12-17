import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportAssetForEngine } from '@/pipeline/exporters';
import {
  renameAssetForLod,
  sanitizeFileStem,
  stripDracoExtension,
  toExactArrayBuffer,
} from '@/pipeline/exporters/engineTransforms';

async function createSampleGlbBuffer(withDracoStub = false): Promise<ArrayBuffer> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('Scene');

  const posAcc = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buffer);
  const uvAcc = doc
    .createAccessor()
    .setType('VEC2')
    .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
    .setBuffer(buffer);
  const idxAcc = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array([0, 1, 2]))
    .setBuffer(buffer);

  const mat = doc
    .createMaterial('M_Hero_Armor')
    .setBaseColorFactor([0.8, 0.8, 0.8, 1])
    .setMetallicFactor(0.9)
    .setRoughnessFactor(0.2);

  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(mat);

  const mesh = doc.createMesh('Armor_Chest').addPrimitive(prim);
  const node = doc.createNode('Armor_Root').setMesh(mesh);
  scene.addChild(node);

  if (withDracoStub) {
    doc.createExtension(KHRDracoMeshCompression).setRequired(true);
  }

  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const bytes = await io.writeBinary(doc);
  return toExactArrayBuffer(bytes);
}

describe('Fase 4 Engine Exporters (Godot, Unity, Unreal)', () => {
  it('sanitiza nombres, elimina extensión Draco y renombra LODs correctamente', async () => {
    expect(sanitizeFileStem('Héroe Espacial v2.0!')).toBe('Heroe_Espacial_v2_0');
    expect(sanitizeFileStem('   ')).toBe('model_3d');

    const doc = new Document();
    const scene = doc.createScene('Scene');
    const mesh = doc.createMesh('Crate');
    const node = doc.createNode('CrateNode').setMesh(mesh);
    scene.addChild(node);
    doc.createExtension(KHRDracoMeshCompression);

    expect(stripDracoExtension(doc)).toBe(true);
    expect(stripDracoExtension(doc)).toBe(false);

    renameAssetForLod(doc, 'Hero_Crate', 2);
    expect(node.getName()).toBe('Hero_Crate_LOD2');
    expect(mesh.getName()).toBe('Crate_LOD2');
  });

  it('exporta .glb directo y paquete .zip completo para Godot 4 (con import_helper.gd)', async () => {
    const glb = await createSampleGlbBuffer(false);

    const directRes = await exportAssetForEngine(glb, [], {
      target: 'godot-4',
      assetName: 'SciFi Crate',
      packageMode: 'glb',
      useOptimized: false,
      includeLods: false,
      extractEngineTextures: false,
      bakeUnrealScaleCm: false,
    });

    expect(directRes.fileName).toBe('SciFi_Crate_godot4.glb');
    expect(directRes.mimeType).toBe('model/gltf-binary');
    const headerMagic = new TextDecoder().decode(new Uint8Array(directRes.buffer, 0, 4));
    expect(headerMagic).toBe('glTF');
    expect(directRes.report.metrics.triangles).toBe(1);

    const zipRes = await exportAssetForEngine(glb, [], {
      target: 'godot-4',
      assetName: 'SciFi Crate',
      packageMode: 'zip',
      useOptimized: false,
      includeLods: false,
      extractEngineTextures: true,
      bakeUnrealScaleCm: false,
    });

    expect(zipRes.fileName).toBe('SciFi_Crate_godot4.zip');
    expect(zipRes.mimeType).toBe('application/zip');

    const zip = await JSZip.loadAsync(zipRes.buffer);
    expect(zip.file('SciFi_Crate_godot4.glb')).not.toBeNull();
    expect(zip.file('export-report.json')).not.toBeNull();
    expect(zip.file('IMPORT_GUIDE.md')).not.toBeNull();

    const reportJson = JSON.parse((await zip.file('export-report.json')?.async('string'))!);
    expect(reportJson.totalByteSize).toBeGreaterThan(0);

    const gdScript = await zip.file('import_helper.gd')?.async('string');
    expect(gdScript).toContain('EditorScenePostImport');
    expect(gdScript).toContain('visibility_range_begin');
    expect(gdScript).toContain('visibility_range_end');
  });

  it('exporta paquetes .zip con LODs para Unity URP y Unity HDRP (sin duplicar LOD0)', async () => {
    const glb = await createSampleGlbBuffer(false);
    const lods = [
      { level: 0, buffer: glb.slice(0) },
      { level: 1, buffer: glb.slice(0) },
      { level: 2, buffer: glb.slice(0) },
    ];

    const urpRes = await exportAssetForEngine(glb, lods, {
      target: 'unity-urp',
      assetName: 'Knight',
      packageMode: 'zip',
      useOptimized: true,
      includeLods: true,
      extractEngineTextures: true,
      bakeUnrealScaleCm: false,
    });
    const urpZip = await JSZip.loadAsync(urpRes.buffer);
    expect(urpZip.file('Knight_unity_urp.glb')).not.toBeNull();
    expect(urpZip.file('lods/Knight_LOD0.glb')).toBeNull();
    expect(urpZip.file('lods/Knight_LOD1.glb')).not.toBeNull();
    expect(urpZip.file('lods/Knight_LOD2.glb')).not.toBeNull();
    const urpGuide = await urpZip.file('IMPORT_GUIDE.md')?.async('string');
    expect(urpGuide).toContain('glTFast');
    expect(urpGuide).toContain('MetallicSmoothness');

    const hdrpRes = await exportAssetForEngine(glb, lods, {
      target: 'unity-hdrp',
      assetName: 'Knight',
      packageMode: 'zip',
      useOptimized: true,
      includeLods: true,
      extractEngineTextures: true,
      bakeUnrealScaleCm: false,
    });
    const hdrpZip = await JSZip.loadAsync(hdrpRes.buffer);
    const hdrpGuide = await hdrpZip.file('IMPORT_GUIDE.md')?.async('string');
    expect(hdrpGuide).toContain('Mask Map');
  });

  it('exporta paquete .zip para Unreal Engine 5 con escala ×100 cm horneada y guía DirectX', async () => {
    const glb = await createSampleGlbBuffer(false);
    const unrealRes = await exportAssetForEngine(glb, [], {
      target: 'unreal-5',
      assetName: 'Dungeon Pillar',
      packageMode: 'zip',
      useOptimized: false,
      includeLods: false,
      extractEngineTextures: true,
      bakeUnrealScaleCm: true,
    });

    expect(unrealRes.fileName).toBe('Dungeon_Pillar_unreal5.zip');
    const zip = await JSZip.loadAsync(unrealRes.buffer);
    const glbBytes = await zip.file('Dungeon_Pillar_unreal5.glb')?.async('uint8array');
    expect(glbBytes).toBeDefined();

    const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
    const readDoc = await io.readBinary(glbBytes!);
    const rootChild = readDoc.getRoot().listScenes()[0].listChildren()[0];
    expect(rootChild.getScale()).toEqual([100, 100, 100]);

    const guide = await zip.file('IMPORT_GUIDE.md')?.async('string');
    expect(guide).toContain('DirectX -Y');
    expect(guide).toContain('sRGB');
  });

  it('permite exportar un nivel LOD individual (ej. LOD2) como .glb ligero independiente', async () => {
    const glb = await createSampleGlbBuffer(false);
    const lod2Res = await exportAssetForEngine(glb, [], {
      target: 'godot-4',
      assetName: 'Bow',
      packageMode: 'glb',
      useOptimized: true,
      includeLods: false,
      selectedLodLevel: 2,
      extractEngineTextures: false,
      bakeUnrealScaleCm: false,
    });

    expect(lod2Res.fileName).toBe('Bow_LOD2_godot4.glb');
    expect(lod2Res.mimeType).toBe('model/gltf-binary');
    const headerMagic = new TextDecoder().decode(new Uint8Array(lod2Res.buffer, 0, 4));
    expect(headerMagic).toBe('glTF');
  });
});
