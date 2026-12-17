import type { ExportTarget } from '@/types/scene';

export interface EngineExportProfile {
  id: ExportTarget;
  name: string;
  shortName: string;
  versionLabel: string;
  recommendedFormat: string;
  coordinateSystem: string;
  upAxis: '+Y' | '+Z';
  forwardAxis: '-Z' | '+Z' | '+X';
  unitScale: '1u = 1m' | '1u = 1cm';
  normalMapConvention: 'opengl' | 'directx';
  roughnessMode: 'roughness' | 'smoothness';
  channelPacking: string;
  lodNamingConvention: string;
  dracoPolicy: string;
  checklist: string[];
}

export const ENGINE_EXPORT_PROFILES: Record<ExportTarget, EngineExportProfile> = {
  'godot-4': {
    id: 'godot-4',
    name: 'Godot Engine',
    shortName: 'Godot 4',
    versionLabel: '4.2+',
    recommendedFormat: '.glb (glTF 2.0 binario)',
    coordinateSystem: 'Mano derecha (Right-handed)',
    upAxis: '+Y',
    forwardAxis: '-Z',
    unitScale: '1u = 1m',
    normalMapConvention: 'opengl',
    roughnessMode: 'roughness',
    channelPacking: 'ORM estándar glTF: R = AO, G = Roughness, B = Metallic',
    lodNamingConvention: 'Jerarquía glTF nativa / sufijos _LOD0, _LOD1, _LOD2',
    dracoPolicy: 'Desactivado (Godot 4 no incluye decodificador Draco por defecto)',
    checklist: [
      'Mantener ejes nativos glTF (+Y Up, Forward -Z) y escala 1m',
      'Conservar Normal Maps en formato OpenGL (+Y)',
      'Empaquetar AO/Roughness/Metallic en textura ORM lineal',
      'Exportar .glb sin compresión Draco + export-report.json',
    ],
  },
  'unity-urp': {
    id: 'unity-urp',
    name: 'Unity URP / Built-in',
    shortName: 'Unity URP',
    versionLabel: '2022 LTS / Unity 6',
    recommendedFormat: '.glb (glTFast) + .zip texturas',
    coordinateSystem: 'Mano izquierda (Left-handed)',
    upAxis: '+Y',
    forwardAxis: '+Z',
    unitScale: '1u = 1m',
    normalMapConvention: 'opengl',
    roughnessMode: 'smoothness',
    channelPacking: 'Metallic-Smoothness: R = Metallic, A = Smoothness (1 - Roughness)',
    lodNamingConvention: 'Sufijos _LOD0, _LOD1, _LOD2 (compatibles con LODGroup)',
    dracoPolicy: 'Desactivado por defecto (opcional si se usa glTFast + Draco)',
    checklist: [
      'Convertir orientación a mano izquierda (+Y Up, Forward +Z)',
      'Invertir Roughness → Smoothness (1 - Roughness) en canal Alfa',
      'Mantener Normal Maps en formato OpenGL (+Y)',
      'Nombrar mallas de detalle como _LOD0, _LOD1, _LOD2',
    ],
  },
  'unity-hdrp': {
    id: 'unity-hdrp',
    name: 'Unity HDRP',
    shortName: 'Unity HDRP',
    versionLabel: '2022 LTS / Unity 6',
    recommendedFormat: '.glb (glTFast) + .zip Mask Map',
    coordinateSystem: 'Mano izquierda (Left-handed)',
    upAxis: '+Y',
    forwardAxis: '+Z',
    unitScale: '1u = 1m',
    normalMapConvention: 'opengl',
    roughnessMode: 'smoothness',
    channelPacking: 'HDRP Mask Map: R = Metallic, G = AO, B = Detail Mask, A = Smoothness',
    lodNamingConvention: 'Sufijos _LOD0, _LOD1, _LOD2 (compatibles con LODGroup)',
    dracoPolicy: 'Desactivado por defecto (opcional si se usa glTFast + Draco)',
    checklist: [
      'Convertir orientación a mano izquierda (+Y Up, Forward +Z)',
      'Generar HDRP Mask Map (R:Metallic, G:AO, B:Detail, A:Smoothness)',
      'Mantener Normal Maps en formato OpenGL (+Y)',
      'Incluir guía de asignación de Mask Map en espacio Lineal',
    ],
  },
  'unreal-5': {
    id: 'unreal-5',
    name: 'Unreal Engine',
    shortName: 'Unreal 5',
    versionLabel: '5.3+',
    recommendedFormat: '.glb (Interchange) + .zip texturas DX',
    coordinateSystem: 'Mano izquierda (Left-handed)',
    upAxis: '+Z',
    forwardAxis: '+X',
    unitScale: '1u = 1cm',
    normalMapConvention: 'directx',
    roughnessMode: 'roughness',
    channelPacking: 'ORM Unreal: R = AO, G = Roughness, B = Metallic (sRGB = False)',
    lodNamingConvention: 'Sufijos _LOD0, _LOD1, _LOD2 para Interchange/FBX',
    dracoPolicy: 'Desactivado para máxima compatibilidad con Interchange',
    checklist: [
      'Convertir ejes a +Z Up, Forward +X (mano izquierda)',
      'Normalizar escala a centímetros (1 unidad = 1 cm) según perfil',
      'Invertir canal Verde del Normal Map (OpenGL +Y → DirectX -Y)',
      'Empaquetar ORM lineal (sRGB=False) + tabla de flags para UE5',
    ],
  },
};

export const EXPORT_TARGET_LIST: EngineExportProfile[] = [
  ENGINE_EXPORT_PROFILES['godot-4'],
  ENGINE_EXPORT_PROFILES['unity-urp'],
  ENGINE_EXPORT_PROFILES['unity-hdrp'],
  ENGINE_EXPORT_PROFILES['unreal-5'],
];
