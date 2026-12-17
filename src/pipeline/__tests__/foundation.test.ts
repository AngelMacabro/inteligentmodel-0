import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { ENGINE_EXPORT_PROFILES, EXPORT_TARGET_LIST } from '@/pipeline/exporters/profiles';
import { OPTIMIZATION_PRESETS, useEditorStore } from '@/store/useEditorStore';
import type { ExportTarget } from '@/types/scene';

describe('Fase 0 Foundation', () => {
  it('cubre los 4 motores de exportación con reglas técnicas consistentes', () => {
    const expectedTargets: ExportTarget[] = ['godot-4', 'unity-urp', 'unity-hdrp', 'unreal-5'];
    expect(EXPORT_TARGET_LIST.map((p) => p.id)).toEqual(expectedTargets);

    const godot = ENGINE_EXPORT_PROFILES['godot-4'];
    expect(godot.normalMapConvention).toBe('opengl');
    expect(godot.roughnessMode).toBe('roughness');
    expect(godot.upAxis).toBe('+Y');
    expect(godot.unitScale).toBe('1u = 1m');

    const unityUrp = ENGINE_EXPORT_PROFILES['unity-urp'];
    expect(unityUrp.normalMapConvention).toBe('opengl');
    expect(unityUrp.roughnessMode).toBe('smoothness');

    const unityHdrp = ENGINE_EXPORT_PROFILES['unity-hdrp'];
    expect(unityHdrp.normalMapConvention).toBe('opengl');
    expect(unityHdrp.roughnessMode).toBe('smoothness');
    expect(unityHdrp.channelPacking).toContain('Mask Map');

    const unreal = ENGINE_EXPORT_PROFILES['unreal-5'];
    expect(unreal.normalMapConvention).toBe('directx');
    expect(unreal.roughnessMode).toBe('roughness');
    expect(unreal.upAxis).toBe('+Z');
    expect(unreal.unitScale).toBe('1u = 1cm');
  });

  it('crea escenas y materiales PBR válidos con @gltf-transform/core', () => {
    const doc = new Document();
    const scene = doc.createScene('Calibration_Scene');
    const node = doc.createNode('Core_Mesh');
    const material = doc
      .createMaterial('M_Brushed_Cobalt')
      .setMetallicFactor(0.88)
      .setRoughnessFactor(0.24);

    scene.addChild(node);
    expect(doc.getRoot().listScenes()).toHaveLength(1);
    expect(doc.getRoot().listNodes()).toHaveLength(1);
    expect(material.getMetallicFactor()).toBeCloseTo(0.88);
    expect(material.getRoughnessFactor()).toBeCloseTo(0.24);
  });

  it('aplica presets de optimización y actualizaciones parciales en Zustand', () => {
    const store = useEditorStore.getState();

    store.applyOptimizationPreset('mobile-vr');
    expect(useEditorStore.getState().optimizationConfig).toEqual(
      OPTIMIZATION_PRESETS['mobile-vr'],
    );

    store.updateOptimizationConfig({ simplifyRatio: 0.5 });
    const updated = useEditorStore.getState().optimizationConfig;
    expect(updated.simplifyRatio).toBe(0.5);
    expect(updated.preset).toBe('custom');

    store.applyOptimizationPreset('desktop-console');
    expect(useEditorStore.getState().optimizationConfig).toEqual(
      OPTIMIZATION_PRESETS['desktop-console'],
    );
  });
});
