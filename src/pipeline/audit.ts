import { ENGINE_EXPORT_PROFILES } from '@/pipeline/exporters/profiles';
import type { ExportTarget, HealthIssue, MaterialInfo, SceneNodeInfo, SceneReport } from '@/types/scene';

function collectNodes(nodes: SceneNodeInfo[], out: SceneNodeInfo[] = []): SceneNodeInfo[] {
  for (const node of nodes) {
    out.push(node);
    if (node.children.length > 0) {
      collectNodes(node.children, out);
    }
  }
  return out;
}

function getMaterialFingerprint(mat: MaterialInfo): string {
  const texKey = mat.textures
    .map((t) => `${t.slot}:${t.name}`)
    .sort()
    .join('|');
  return [
    mat.baseColorHex.toLowerCase(),
    mat.metallic.toFixed(2),
    mat.roughness.toFixed(2),
    mat.emissiveHex.toLowerCase(),
    mat.alphaMode,
    mat.doubleSided ? '1' : '0',
    texKey,
  ].join(';');
}

export function runSceneHealthAudit(
  report: SceneReport,
  exportTarget: ExportTarget,
): HealthIssue[] {
  const profile = ENGINE_EXPORT_PROFILES[exportTarget];

  if (report.sourceFormat === 'demo') {
    return [
      {
        id: 'demo_scene_info',
        severity: 'info',
        title: `Escena de calibración PBR (${profile.shortName})`,
        description:
          'Arrastra un archivo (.glb, .gltf, .fbx, .obj+.mtl, .stl o .zip) al visor o usa "Importar 3D" para auditar un modelo real.',
      },
    ];
  }

  const issues: HealthIssue[] = [];

  if (report.missingResources.length > 0) {
    issues.push({
      id: 'missing_resources',
      severity: 'error',
      title: `${report.missingResources.length} recurso(s) externo(s) faltante(s)`,
      description: `No se pudieron resolver: ${report.missingResources.join(', ')}.`,
      suggestion:
        'Arrastra la carpeta completa o un .zip que incluya el modelo junto con sus texturas y archivo .mtl.',
    });
  }

  if (report.convertedLegacyMaterials > 0) {
    issues.push({
      id: 'legacy_materials_converted',
      severity: 'info',
      title: `${report.convertedLegacyMaterials} material(es) legacy normalizado(s) a PBR`,
      description:
        'Se convirtieron materiales Phong/Lambert a PBR Metallic-Roughness para previsualización y exportación uniforme.',
    });
  }

  if (report.totalTriangles > 100_000) {
    issues.push({
      id: 'high_poly_count',
      severity: 'warning',
      title: `Conteo poligonal elevado (${report.totalTriangles.toLocaleString()} triángulos)`,
      description:
        'Puede impactar el rendimiento en móviles, web o escenas con múltiples instancias.',
      suggestion: 'Aplica simplificación y generación de LODs en la pestaña Optimizar.',
    });
  }

  const maxDim = Math.max(...report.boundingBox.size);
  if (maxDim > 100 || (maxDim > 0 && maxDim < 0.01)) {
    issues.push({
      id: 'extreme_scale',
      severity: 'warning',
      title: 'Escala física inusual detectada',
      description: `La dimensión mayor del asset es ${maxDim.toFixed(3)} m (posible exportación en cm o mm sin normalizar).`,
      suggestion: `Verifica la escala (${profile.unitScale}) antes de exportar a ${profile.shortName}.`,
    });
  }

  const materialById = new Map<string, MaterialInfo>(report.materials.map((m) => [m.id, m]));
  const allNodes = collectNodes(report.nodes);
  const nonUniformNodes: SceneNodeInfo[] = [];
  const missingUvNodes: SceneNodeInfo[] = [];
  const missingTangentNodes: SceneNodeInfo[] = [];

  for (const node of allNodes) {
    if (node.hasNegativeScale) {
      issues.push({
        id: `negative_scale_${node.id}`,
        severity: 'error',
        title: `Escala negativa en "${node.name}"`,
        description: `Escala (${node.scale.join(', ')}). Una escala negativa invierte la orientación de caras (winding) y normales.`,
        targetNodeId: node.id,
        suggestion: 'Revisa el modo "Orientación Caras" y aplica Freeze Transforms antes de exportar.',
      });
    } else if (node.hasNonUniformScale) {
      nonUniformNodes.push(node);
    }

    if (node.type === 'Mesh' && node.attributes) {
      if (!node.attributes.hasUV0) {
        missingUvNodes.push(node);
      }
      if (!node.attributes.hasTangents) {
        const usesNormalMap = node.materialIds.some((mid) =>
          materialById.get(mid)?.textures.some((t) => t.slot === 'normal'),
        );
        if (usesNormalMap) {
          missingTangentNodes.push(node);
        }
      }
    }
  }

  if (nonUniformNodes.length > 0) {
    issues.push({
      id: 'non_uniform_scale',
      severity: 'warning',
      title: `${nonUniformNodes.length} nodo(s) con escala distinta de 1.0`,
      description: `Ejemplo: "${nonUniformNodes[0].name}" (${nonUniformNodes[0].scale.join(', ')}). Puede causar deformaciones al animar o generar colisiones.`,
      targetNodeId: nonUniformNodes[0].id,
      suggestion: 'Activa "Aplicar transformaciones (Freeze)" en la pestaña Optimizar.',
    });
  }

  if (missingUvNodes.length > 0) {
    issues.push({
      id: 'missing_uv0',
      severity: 'warning',
      title: `${missingUvNodes.length} malla(s) sin coordenadas UV0`,
      description: `Malla afectada: "${missingUvNodes[0].name}". No podrá mapear texturas PBR ni lightmaps correctamente.`,
      targetNodeId: missingUvNodes[0].id,
      suggestion: 'Despliega UVs en tu software 3D antes de texturizar.',
    });
  }

  if (missingTangentNodes.length > 0) {
    issues.push({
      id: 'missing_tangents',
      severity: 'info',
      title: `${missingTangentNodes.length} malla(s) con Normal Map sin tangentes precalculadas`,
      description: `Ejemplo: "${missingTangentNodes[0].name}". El motor calculará tangentes en tiempo de importación.`,
      targetNodeId: missingTangentNodes[0].id,
      suggestion: 'Recomendado exportar con tangentes MikkTSpace para evitar costuras de sombreado.',
    });
  }

  const nonPotTextures: { label: string; materialId: string }[] = [];
  const oversizedTextures: { label: string; materialId: string }[] = [];

  for (const mat of report.materials) {
    for (const tex of mat.textures) {
      if (tex.width > 0 && tex.height > 0) {
        if (!tex.isPowerOfTwo) {
          nonPotTextures.push({ label: `${tex.name} (${tex.width}×${tex.height})`, materialId: mat.id });
        }
        if (tex.width > 2048 || tex.height > 2048) {
          oversizedTextures.push({
            label: `${tex.name} (${tex.width}×${tex.height})`,
            materialId: mat.id,
          });
        }
      }
    }
  }

  if (nonPotTextures.length > 0) {
    issues.push({
      id: 'non_pot_textures',
      severity: 'warning',
      title: `${nonPotTextures.length} textura(s) sin potencia de dos (Non-POT)`,
      description: `Afectadas: ${nonPotTextures
        .slice(0, 4)
        .map((t) => t.label)
        .join(', ')}${nonPotTextures.length > 4 ? '…' : ''}.`,
      targetMaterialId: nonPotTextures[0].materialId,
      suggestion:
        'Redimensiona a potencia de dos (512/1024/2048) para habilitar mipmaps y compresión GPU óptima.',
    });
  }

  if (oversizedTextures.length > 0) {
    issues.push({
      id: 'oversized_textures',
      severity: 'warning',
      title: `${oversizedTextures.length} textura(s) superior(es) a 2K`,
      description: `Texturas > 2048px: ${oversizedTextures
        .slice(0, 4)
        .map((t) => t.label)
        .join(', ')}${oversizedTextures.length > 4 ? '…' : ''}.`,
      targetMaterialId: oversizedTextures[0].materialId,
      suggestion: 'Reduce la resolución máxima a 2048 o 1024 px para ahorrar VRAM.',
    });
  }

  if (report.estimatedVramBytes > 128 * 1024 * 1024) {
    issues.push({
      id: 'high_vram_usage',
      severity: 'warning',
      title: `Consumo estimado de VRAM alto (${(report.estimatedVramBytes / (1024 * 1024)).toFixed(1)} MB)`,
      description: 'Supera el umbral recomendado de 128 MB por asset individual.',
      suggestion: 'Reduce la resolución de texturas y empaqueta canales ORM/Mask Map.',
    });
  }

  // Duplicate materials check
  const fingerprintGroups = new Map<string, MaterialInfo[]>();
  for (const mat of report.materials) {
    const fp = getMaterialFingerprint(mat);
    const list = fingerprintGroups.get(fp) ?? [];
    list.push(mat);
    fingerprintGroups.set(fp, list);
  }
  const duplicateGroupCount = Array.from(fingerprintGroups.values()).filter((g) => g.length > 1).length;
  if (duplicateGroupCount > 0) {
    issues.push({
      id: 'duplicate_materials',
      severity: 'warning',
      title: `${duplicateGroupCount} grupo(s) de materiales duplicados`,
      description: 'Existen materiales con propiedades y mapas idénticos que generan draw calls extra.',
      suggestion: 'Activa "Deduplicar materiales y texturas" en la pestaña Optimizar.',
    });
  }

  // Engine-specific compatibility rules
  for (const mat of report.materials) {
    const hasNormal = mat.textures.some((t) => t.slot === 'normal');
    if (hasNormal) {
      if (profile.normalMapConvention === 'directx' && mat.normalConvention === 'opengl') {
        issues.push({
          id: `normal_conv_unreal_${mat.id}`,
          severity: 'info',
          title: `Normal Map OpenGL en "${mat.name}" para ${profile.shortName}`,
          description:
            'Unreal Engine utiliza normales DirectX (-Y). Se invertirá automáticamente el canal Verde al exportar.',
          targetMaterialId: mat.id,
          suggestion: 'Puedes previsualizarlo cambiando la convención a DirectX en el editor del material.',
        });
      } else if (profile.normalMapConvention === 'opengl' && mat.normalConvention === 'directx') {
        issues.push({
          id: `normal_conv_gl_${mat.id}`,
          severity: 'warning',
          title: `Normal Map DirectX en "${mat.name}" para ${profile.shortName}`,
          description: `${profile.shortName} espera normales OpenGL (+Y). Con el canal Y invertido la iluminación se verá hundida.`,
          targetMaterialId: mat.id,
          suggestion: 'Cambia la convención a OpenGL (+Y) en el material o deja que el exportador lo normalice.',
        });
      }
    }
  }

  if (profile.roughnessMode === 'smoothness') {
    const hasRoughnessMap = report.materials.some((m) =>
      m.textures.some((t) => t.slot === 'roughness'),
    );
    if (hasRoughnessMap) {
      issues.push({
        id: `unity_smoothness_packing_${exportTarget}`,
        severity: 'info',
        title: `Conversión automática Roughness → Smoothness (${profile.shortName})`,
        description: `${profile.shortName} espera Smoothness (1 - Roughness). El exportador generará el mapa empaquetado (${exportTarget === 'unity-hdrp' ? 'HDRP Mask Map' : 'Metallic-Smoothness'}).`,
      });
    }
  }

  return issues;
}
