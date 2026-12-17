import type { Document } from '@gltf-transform/core';
import { ENGINE_EXPORT_PROFILES } from '@/pipeline/exporters/profiles';
import type { ExportReport } from '@/types/scene';

export function sanitizeFileStem(name: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'model_3d';
}

export function stripDracoExtension(doc: Document): boolean {
  const dracoExt = doc
    .getRoot()
    .listExtensionsUsed()
    .find((ext) => ext.extensionName === 'KHR_draco_mesh_compression');

  if (!dracoExt) return false;
  dracoExt.dispose();
  return true;
}

export function applyUniformScale(doc: Document, factor: number): void {
  if (Math.abs(factor - 1) <= 1e-6) return;

  const scenes = doc.getRoot().listScenes();
  for (const scene of scenes) {
    for (const child of scene.listChildren()) {
      const [sx, sy, sz] = child.getScale();
      child.setScale([sx * factor, sy * factor, sz * factor]);
      const [tx, ty, tz] = child.getTranslation();
      child.setTranslation([tx * factor, ty * factor, tz * factor]);
    }
  }
}

export function renameAssetForLod(doc: Document, stem: string, lodLevel: number): void {
  const suffix = `_LOD${lodLevel}`;
  const scenes = doc.getRoot().listScenes();

  for (const scene of scenes) {
    const children = scene.listChildren();
    if (children.length === 1) {
      children[0].setName(`${stem}${suffix}`);
    }
  }

  const meshes = doc.getRoot().listMeshes();
  meshes.forEach((mesh, index) => {
    const base = mesh.getName() ? sanitizeFileStem(mesh.getName()) : `${stem}_Mesh${index}`;
    const cleanBase = base.replace(/_LOD\d+$/i, '');
    mesh.setName(`${cleanBase}${suffix}`);
  });
}

export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function buildImportGuideMarkdown(report: ExportReport): string {
  const profile = ENGINE_EXPORT_PROFILES[report.target];
  const lines: string[] = [
    `# Guía de Importación — ${profile.name} (${profile.versionLabel})`,
    '',
    `- **Asset:** \`${report.assetName}\``,
    `- **Motor destino:** ${profile.name}`,
    `- **Fecha de exportación:** ${report.exportedAt}`,
    `- **Métricas:** ${report.metrics.triangles.toLocaleString()} triángulos · ${report.metrics.vertices.toLocaleString()} vértices · ${report.metrics.meshes} mallas · ${report.metrics.materials} materiales`,
    '',
    '## Transformaciones aplicadas',
    ...report.transformationsApplied.map((t) => `- ${t}`),
    '',
  ];

  if (report.target === 'godot-4') {
    lines.push(
      '## Pasos en Godot 4',
      '1. Copia el archivo `.glb` (y la carpeta `textures/` si deseas asignar mapas manualmente) dentro de `res://assets/`.',
      '2. Godot 4 importa `.glb` de forma nativa con ejes `+Y Up`, escala `1m` y Normal Maps OpenGL (`+Y`).',
      '3. Para usar texturas ORM externas en un `StandardMaterial3D`:',
      '   - Asigna `*_ORM.png` en **Ambient Occlusion**, **Roughness** y **Metallic** con los canales `R`, `G` y `B` respectivamente.',
      '4. Opcional: utiliza el script adjunto `import_helper.gd` como **Import Script** en la pestaña Importación de Godot para asignar rangos HLOD (`visibility_range`) a nodos `_LOD0`, `_LOD1` y `_LOD2`.',
      '5. Si incluiste LODs, el `.glb` principal corresponde a `LOD0` y la carpeta `lods/` contiene los niveles más ligeros (`_LOD1`, `_LOD2`).',
      '',
    );
  } else if (report.target === 'unity-urp') {
    lines.push(
      '## Pasos en Unity (URP / Built-in)',
      '1. Instala el paquete oficial **glTFast** (`com.unity.cloud.gltfast`) desde el Package Manager si importas `.glb` directamente.',
      '2. Para materiales **URP/Lit** con texturas externas:',
      '   - Desmarca **sRGB (Color Texture)** en `*_MetallicSmoothness.png` y asígnalo en **Metallic Map** (`R=Metallic`, `A=Smoothness`).',
      '   - Marca `*_Normal_GL.png` como **Texture Type: Normal map**.',
      '3. Si incluiste la carpeta `lods/`, el `.glb` principal actúa como `LOD0` y `lods/` aporta los niveles más ligeros (`_LOD1`, `_LOD2`) para el componente **LOD Group**.',
      '',
    );
  } else if (report.target === 'unity-hdrp') {
    lines.push(
      '## Pasos en Unity HDRP',
      '1. Instala **glTFast** desde el Package Manager para importar los `.glb` directamente en Unity.',
      '2. Configura las texturas en `textures/`:',
      '   - Desmarca **sRGB (Color Texture)** en `*_MaskMap.png` y asígnalo en el slot **Mask Map** de `HDRP/Lit` (`R=Metallic`, `G=AO`, `B=Detail`, `A=Smoothness`).',
      '   - Marca `*_Normal_GL.png` como **Texture Type: Normal map**.',
      '3. Si incluiste `lods/`, el `.glb` principal es `LOD0` y `lods/` aporta los niveles `_LOD1` y `_LOD2` para tu **LOD Group**.',
      '',
    );
  } else {
    lines.push(
      '## Pasos en Unreal Engine 5',
      '1. Arrastra el archivo `.glb` al **Content Browser** (el framework **Interchange** de UE5 convierte automáticamente los ejes glTF a `+Z Up` / `+X Forward`).',
      '2. Si utilizas las texturas externas de `textures/`:',
      '   - **`*_ORM.png`**: **¡MUY IMPORTANTE!** Abre la textura en UE5 y **desactiva `sRGB`** (`Compression Settings: Masks`). Conecta `R → Ambient Occlusion`, `G → Roughness`, `B → Metallic`.',
      '   - **`*_Normal_DX.png`**: ya tiene el canal Verde invertido (`DirectX -Y`). Usa `Compression Settings: Normalmap`.',
      '3. Si incluiste `lods/`, el `.glb` principal corresponde a `LOD0` y `lods/` contiene `_LOD1` y `_LOD2` para importarlos como niveles en el **Static Mesh Editor**.',
      '',
    );
  }

  if (report.textures.length > 0) {
    lines.push(
      '## Tabla de Texturas y Flags',
      '',
      '| Archivo | Material | Canal | sRGB | Resolución | Nota en Motor |',
      '|---|---|---|---|---|---|',
      ...report.textures.map(
        (t) =>
          `| \`${t.filePath}\` | ${t.materialName} | ${t.slot} | ${t.srgbFlag ? 'ON (sRGB)' : 'OFF (Linear)'} | ${t.width}×${t.height} | ${t.engineNote} |`,
      ),
      '',
    );
  }

  return lines.join('\n');
}
