import type { Document, WebIO } from '@gltf-transform/core';
import {
  renameAssetForLod,
  sanitizeFileStem,
  stripDracoExtension,
} from '@/pipeline/exporters/engineTransforms';
import { extractEngineTextures } from '@/pipeline/exporters/textureExtractor';
import type { ExportedTextureRecord, ExportOptions } from '@/types/scene';

export interface PreparedEngineExport {
  mainGlbBytes: Uint8Array;
  extraFiles: Map<string, Uint8Array>;
  textures: ExportedTextureRecord[];
  transformationsApplied: string[];
}

export function buildGodotImportScript(assetStem: string): string {
  return `@tool
extends EditorScenePostImport

# Script de ayuda generado por IntelligentModels 3D para ${assetStem}
# Asigna este archivo en la pestaña "Importar" de Godot 4 -> Import Script.

const LOD_RANGES := {
\t"_LOD0": [0.0, 15.0],
\t"_LOD1": [15.0, 40.0],
\t"_LOD2": [40.0, 120.0],
}

func _post_import(scene: Node) -> Object:
\t_configure_node(scene)
\treturn scene

func _configure_node(node: Node) -> void:
\tif node is MeshInstance3D:
\t\tvar mesh_inst := node as MeshInstance3D
\t\tfor suffix in LOD_RANGES.keys():
\t\t\tif mesh_inst.name.ends_with(suffix):
\t\t\t\tvar range_vals: Array = LOD_RANGES[suffix]
\t\t\t\tmesh_inst.visibility_range_begin = range_vals[0]
\t\t\t\tmesh_inst.visibility_range_end = range_vals[1]
\t\t\t\tmesh_inst.visibility_range_fade_mode = GeometryInstance3D.VISIBILITY_RANGE_FADE_SELF
\t\t\t\tbreak
\tfor child in node.get_children():
\t\t_configure_node(child)
`;
}

export async function prepareGodotExport(
  doc: Document,
  io: WebIO,
  options: ExportOptions,
  lodDocs: { level: number; doc: Document }[],
  onProgress?: (stage: string, percent: number) => void,
): Promise<PreparedEngineExport> {
  const stem = sanitizeFileStem(options.assetName);
  const transformationsApplied: string[] = [
    'Ejes nativos glTF (+Y Up, Forward -Z) y escala 1u = 1m conservados para Godot 4',
    'Normal Maps mantenidos en convención OpenGL (+Y)',
  ];

  const stripped = stripDracoExtension(doc);
  if (stripped) {
    transformationsApplied.push('Compresión Draco removida (compatibilidad nativa Godot 4)');
  } else {
    transformationsApplied.push('Exportación sin Draco (decodificador nativo directo en Godot 4)');
  }

  onProgress?.('Serializando .glb para Godot 4...', 30);
  const mainGlbBytes = await io.writeBinary(doc);
  const extraFiles = new Map<string, Uint8Array>();

  if (options.packageMode === 'zip') {
    const secondaryLods = lodDocs.filter((lod) => lod.level > 0);
    if (options.includeLods && secondaryLods.length > 0) {
      for (const lod of secondaryLods) {
        stripDracoExtension(lod.doc);
        renameAssetForLod(lod.doc, stem, lod.level);
        const bytes = await io.writeBinary(lod.doc);
        extraFiles.set(`lods/${stem}_LOD${lod.level}.glb`, bytes);
      }
      transformationsApplied.push(
        `LOD0 en el .glb principal + ${secondaryLods.length} niveles secundarios en lods/ (_LOD1.._LOD${secondaryLods[secondaryLods.length - 1].level})`,
      );
    }

    extraFiles.set('import_helper.gd', new TextEncoder().encode(buildGodotImportScript(stem)));
    transformationsApplied.push('Incluido script GDScript import_helper.gd (EditorScenePostImport)');
  }

  let textures: ExportedTextureRecord[] = [];
  if (options.packageMode === 'zip' && options.extractEngineTextures) {
    const extracted = await extractEngineTextures(doc, 'godot-4', onProgress);
    textures = extracted.map((item) => {
      extraFiles.set(item.record.filePath, item.bytes);
      return item.record;
    });
    if (textures.length > 0) {
      transformationsApplied.push(`Extraídas ${textures.length} texturas (incluyendo ORM lineal)`);
    }
  }

  return {
    mainGlbBytes,
    extraFiles,
    textures,
    transformationsApplied,
  };
}
