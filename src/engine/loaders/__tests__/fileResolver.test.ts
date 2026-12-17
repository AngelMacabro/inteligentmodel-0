import JSZip from 'jszip';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVirtualBundle,
  normalizeVirtualPath,
  type VirtualInputFile,
} from '@/engine/loaders/fileResolver';
import { convertLegacyMaterialToPBR } from '@/engine/loaders/modelLoader';
import { isPowerOfTwo } from '@/engine/ViewportEngine';
import { INITIAL_IR_SUMMARY, useEditorStore } from '@/store/useEditorStore';

function makeInput(path: string, content: string | Uint8Array = 'dummy'): VirtualInputFile {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const arrayCopy = new Uint8Array(bytes.byteLength);
  arrayCopy.set(bytes);
  return {
    path,
    name: path.split('/').pop() || path,
    file: new Blob([arrayCopy.buffer]),
  };
}

describe('Fase 1 Ingestion & Viewport Helpers', () => {
  it('normaliza rutas Windows, ./ y mayúsculas/minúsculas correctamente', () => {
    expect(normalizeVirtualPath('./Textures\\Brick_Albedo.PNG')).toBe(
      'textures/brick_albedo.png',
    );
    expect(normalizeVirtualPath('/models/sub/../Props/Crate.glb')).toBe('models/props/crate.glb');
  });

  it('selecciona el formato primario por prioridad (.glb > .gltf > .fbx > .obj > .stl)', async () => {
    const bundle = await buildVirtualBundle([
      makeInput('mesh.stl'),
      makeInput('mesh.obj'),
      makeInput('scene.gltf'),
      makeInput('hero.glb'),
    ]);
    expect(bundle.primaryFormat).toBe('glb');
    expect(bundle.primaryFile.name).toBe('hero.glb');
    bundle.revokeAll();
  });

  it('lanza un error claro cuando no hay ningún modelo 3D compatible', async () => {
    await expect(
      buildVirtualBundle([makeInput('readme.txt'), makeInput('albedo.png')]),
    ).rejects.toThrow(/No se encontró ningún modelo 3D compatible/);
  });

  it('desempaqueta un .zip ignorando __MACOSX y resuelve texturas relativas y faltantes', async () => {
    const zip = new JSZip();
    zip.file('__MACOSX/._crate.obj', 'junk');
    zip.file('asset/crate.obj', 'mtllib crate.mtl\nv 0 0 0\n');
    zip.file('asset/crate.mtl', 'newmtl wood\nmap_Kd textures/wood_diffuse.png\n');
    zip.file('asset/textures/wood_diffuse.png', new Uint8Array([137, 80, 78, 71]));
    zip.file('asset/extra_normal.png', new Uint8Array([1, 2, 3, 4]));

    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    const bundle = await buildVirtualBundle([makeInput('crate_pack.zip', zipBytes)]);

    expect(bundle.primaryFormat).toBe('obj');
    expect(bundle.primaryFile.path).toBe('asset/crate.obj');
    expect(bundle.filesByPath.has('__macosx/._crate.obj')).toBe(false);

    const manager = bundle.createLoadingManager();
    const modifier = manager.resolveURL;

    // Relativo al directorio del modelo
    expect(bundle.resolveResource('textures/wood_diffuse.png')?.path).toBe(
      'asset/textures/wood_diffuse.png',
    );
    const resolvedRelative = modifier('textures/wood_diffuse.png');
    expect(resolvedRelative).toMatch(/^(blob:|mock-blob:\/\/)/);

    // Fallback por basename
    expect(bundle.resolveResource('C:\\Users\\artist\\Desktop\\extra_normal.png')?.path).toBe(
      'asset/extra_normal.png',
    );
    const resolvedBasename = modifier('C:\\Users\\artist\\Desktop\\extra_normal.png');
    expect(resolvedBasename).toMatch(/^(blob:|mock-blob:\/\/)/);

    // Recurso faltante registrado sin duplicados
    modifier('missing_roughness.png');
    modifier('textures/missing_roughness.png');
    expect(bundle.missingResources).toEqual(['missing_roughness.png']);

    bundle.revokeAll();
  });

  it('convierte materiales Phong y Lambert legacy a MeshStandardMaterial PBR', () => {
    const phong = new THREE.MeshPhongMaterial({
      name: 'Legacy_Phong',
      color: 0xff0000,
      shininess: 64,
    });
    const resPhong = convertLegacyMaterialToPBR(phong);
    expect(resPhong.converted).toBe(true);
    expect(resPhong.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    const stdPhong = resPhong.material as THREE.MeshStandardMaterial;
    expect(stdPhong.name).toBe('Legacy_Phong');
    expect(stdPhong.roughness).toBeCloseTo(0.2, 5);
    stdPhong.dispose();

    const lambert = new THREE.MeshLambertMaterial({ name: 'Legacy_Lambert' });
    const resLambert = convertLegacyMaterialToPBR(lambert);
    expect(resLambert.converted).toBe(true);
    expect((resLambert.material as THREE.MeshStandardMaterial).roughness).toBeCloseTo(0.85, 5);
    resLambert.material.dispose();
  });

  it('valida potencia de dos (POT) y actualiza iluminación e IR en Zustand', () => {
    expect(isPowerOfTwo(512)).toBe(true);
    expect(isPowerOfTwo(2048)).toBe(true);
    expect(isPowerOfTwo(1920)).toBe(false);
    expect(isPowerOfTwo(0)).toBe(false);

    const store = useEditorStore.getState();
    store.updateLighting({ preset: 'outdoor', rotationDeg: 135, exposure: 1.4, shadowsEnabled: false });
    expect(useEditorStore.getState().lighting).toEqual({
      preset: 'outdoor',
      rotationDeg: 135,
      exposure: 1.4,
      shadowsEnabled: false,
    });

    store.setIrSummary({
      status: 'ready',
      byteSize: 4096,
      scenes: 1,
      meshes: 2,
      materials: 1,
      textures: 1,
      extensions: ['KHR_materials_pbrSpecularGlossiness'],
    });
    expect(useEditorStore.getState().irSummary.status).toBe('ready');
    expect(useEditorStore.getState().irSummary.meshes).toBe(2);

    store.setIrSummary(INITIAL_IR_SUMMARY);
    expect(useEditorStore.getState().irSummary.status).toBe('idle');
  });
});
