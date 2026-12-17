import { WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import JSZip from 'jszip';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  buildImportGuideMarkdown,
  sanitizeFileStem,
  toExactArrayBuffer,
} from '@/pipeline/exporters/engineTransforms';
import { prepareGodotExport, type PreparedEngineExport } from '@/pipeline/exporters/godot';
import { ENGINE_EXPORT_PROFILES } from '@/pipeline/exporters/profiles';
import { normalizeDirectXNormalMapsInDocument } from '@/pipeline/exporters/textureExtractor';
import { prepareUnityExport } from '@/pipeline/exporters/unity';
import { prepareUnrealExport } from '@/pipeline/exporters/unreal';
import { computeDocumentStats } from '@/pipeline/geometry';
import type { ExportOptions, ExportReport, ExportWorkerResult } from '@/types/scene';

const TARGET_FILENAME_SLUG: Record<ExportOptions['target'], string> = {
  'godot-4': 'godot4',
  'unity-urp': 'unity_urp',
  'unity-hdrp': 'unity_hdrp',
  'unreal-5': 'unreal5',
};

export async function exportAssetForEngine(
  mainBuffer: ArrayBuffer,
  lodBuffers: { level: number; buffer: ArrayBuffer }[],
  options: ExportOptions,
  onProgress?: (stage: string, percent: number) => void,
): Promise<ExportWorkerResult> {
  onProgress?.('Inicializando exportador...', 10);
  await MeshoptDecoder.ready;

  const io = new WebIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const doc = await io.readBinary(new Uint8Array(mainBuffer));
  const isSpecificSecondaryLod =
    options.selectedLodLevel !== undefined && options.selectedLodLevel > 0;
  const shouldIncludeSecondaryLods =
    options.packageMode === 'zip' && options.includeLods && !isSpecificSecondaryLod;

  const lodDocs = shouldIncludeSecondaryLods
    ? await Promise.all(
        lodBuffers.map(async (item) => ({
          level: item.level,
          doc: await io.readBinary(new Uint8Array(item.buffer)),
        })),
      )
    : [];

  let normalizedDirectXCount = 0;
  if (options.directxMaterialNames && options.directxMaterialNames.length > 0) {
    normalizedDirectXCount = await normalizeDirectXNormalMapsInDocument(
      doc,
      options.directxMaterialNames,
    );
    for (const lod of lodDocs) {
      await normalizeDirectXNormalMapsInDocument(lod.doc, options.directxMaterialNames);
    }
  }

  let prepared: PreparedEngineExport;
  if (options.target === 'godot-4') {
    prepared = await prepareGodotExport(doc, io, options, lodDocs, onProgress);
  } else if (options.target === 'unreal-5') {
    prepared = await prepareUnrealExport(doc, io, options, lodDocs, onProgress);
  } else {
    prepared = await prepareUnityExport(doc, io, options, lodDocs, onProgress);
  }

  if (normalizedDirectXCount > 0) {
    prepared.transformationsApplied.unshift(
      `Normalizado(s) ${normalizedDirectXCount} Normal Map(s) DirectX (-Y) → OpenGL (+Y) en el .glb`,
    );
  }

  const stem = sanitizeFileStem(options.assetName);
  const slug = TARGET_FILENAME_SLUG[options.target];
  const profile = ENGINE_EXPORT_PROFILES[options.target];
  const lodTag = isSpecificSecondaryLod ? `_LOD${options.selectedLodLevel}` : '';
  const glbFileName = `${stem}${lodTag}_${slug}.glb`;

  const stats = computeDocumentStats(doc, prepared.mainGlbBytes.byteLength);

  if (options.packageMode === 'glb') {
    const report: ExportReport = {
      generator: 'IntelligentModels 3D',
      exportedAt: new Date().toISOString(),
      target: options.target,
      engineName: profile.name,
      assetName: options.assetName,
      packageMode: 'glb',
      totalByteSize: prepared.mainGlbBytes.byteLength,
      filesIncluded: [glbFileName],
      metrics: {
        vertices: stats.vertices,
        triangles: stats.triangles,
        meshes: stats.meshes,
        materials: stats.materials,
        textures: stats.textures,
      },
      textures: [],
      transformationsApplied: prepared.transformationsApplied,
    };

    onProgress?.('Exportación completada', 100);
    return {
      fileName: glbFileName,
      mimeType: 'model/gltf-binary',
      buffer: toExactArrayBuffer(prepared.mainGlbBytes),
      report,
    };
  }

  onProgress?.('Generando paquete .zip y guía de importación...', 80);

  const filesIncluded = [
    glbFileName,
    ...Array.from(prepared.extraFiles.keys()),
    'export-report.json',
    'IMPORT_GUIDE.md',
  ];

  let extraBytesTotal = 0;
  for (const bytes of prepared.extraFiles.values()) {
    extraBytesTotal += bytes.byteLength;
  }

  const report: ExportReport = {
    generator: 'IntelligentModels 3D',
    exportedAt: new Date().toISOString(),
    target: options.target,
    engineName: profile.name,
    assetName: options.assetName,
    packageMode: 'zip',
    totalByteSize: prepared.mainGlbBytes.byteLength + extraBytesTotal,
    filesIncluded,
    metrics: {
      vertices: stats.vertices,
      triangles: stats.triangles,
      meshes: stats.meshes,
      materials: stats.materials,
      textures: stats.textures,
    },
    textures: prepared.textures,
    transformationsApplied: prepared.transformationsApplied,
  };

  const guideMd = buildImportGuideMarkdown(report);
  const guideBytes = new TextEncoder().encode(guideMd);
  report.totalByteSize = prepared.mainGlbBytes.byteLength + extraBytesTotal + guideBytes.byteLength;

  const zip = new JSZip();
  zip.file(glbFileName, prepared.mainGlbBytes);
  for (const [path, bytes] of prepared.extraFiles.entries()) {
    zip.file(path, bytes);
  }

  zip.file('IMPORT_GUIDE.md', guideBytes);
  zip.file('export-report.json', JSON.stringify(report, null, 2));

  const zipBytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  report.totalByteSize = zipBytes.byteLength;
  onProgress?.('Paquete listo para descarga', 100);

  return {
    fileName: `${stem}${lodTag}_${slug}.zip`,
    mimeType: 'application/zip',
    buffer: toExactArrayBuffer(zipBytes),
    report,
  };
}
