import { Node, type Document, type WebIO } from '@gltf-transform/core';
import {
  center,
  clearNodeTransform,
  cloneDocument,
  dedup,
  flatten,
  getBounds,
  join,
  prune,
  simplify,
  weld,
} from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import type {
  DocumentStatsSnapshot,
  LodLevelResult,
  OptimizationConfig,
} from '@/types/scene';

export function computeDocumentStats(doc: Document, byteSize: number): DocumentStatsSnapshot {
  const root = doc.getRoot();
  const meshes = root.listMeshes();
  const materials = root.listMaterials();
  const textures = root.listTextures();

  let vertices = 0;
  let triangles = 0;

  for (const mesh of meshes) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const vCount = pos ? pos.getCount() : 0;
      vertices += vCount;

      const indices = prim.getIndices();
      triangles += indices ? Math.floor(indices.getCount() / 3) : Math.floor(vCount / 3);
    }
  }

  let textureVram = 0;
  for (const tex of textures) {
    const size = tex.getSize();
    if (size && size[0] > 0 && size[1] > 0) {
      textureVram += Math.round(size[0] * size[1] * 4 * 1.333);
    }
  }

  return {
    vertices,
    triangles,
    meshes: meshes.length,
    materials: materials.length,
    textures: textures.length,
    byteSize,
    estimatedVramBytes: vertices * 32 + triangles * 12 + textureVram,
  };
}

export async function optimizeDocumentGeometry(
  doc: Document,
  config: OptimizationConfig,
  onProgress?: (stage: string, percent: number) => void,
): Promise<string[]> {
  await MeshoptSimplifier.ready;
  const stepsApplied: string[] = [];

  if (config.weldVertices) {
    onProgress?.('Soldando vértices duplicados (Weld)...', 15);
    await doc.transform(weld());
    stepsApplied.push('Weld vértices');
  }

  if (config.targetMaxSizeMeters !== null && config.targetMaxSizeMeters > 0) {
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    if (scene) {
      const bounds = getBounds(scene);
      const maxDim = Math.max(
        bounds.max[0] - bounds.min[0],
        bounds.max[1] - bounds.min[1],
        bounds.max[2] - bounds.min[2],
      );
      if (maxDim > 1e-6) {
        const factor = config.targetMaxSizeMeters / maxDim;
        for (const child of scene.listChildren()) {
          const [sx, sy, sz] = child.getScale();
          child.setScale([sx * factor, sy * factor, sz * factor]);
          const [tx, ty, tz] = child.getTranslation();
          child.setTranslation([tx * factor, ty * factor, tz * factor]);
        }
        stepsApplied.push(`Escala normalizada (${config.targetMaxSizeMeters} m)`);
      }
    }
  }

  if (config.freezeTransforms) {
    onProgress?.('Aplicando transformaciones (Freeze)...', 25);
    await doc.transform(flatten());

    const animatedNodes = new Set<Node>();
    for (const anim of doc.getRoot().listAnimations()) {
      for (const channel of anim.listChannels()) {
        const target = channel.getTargetNode();
        if (target) animatedNodes.add(target);
      }
    }

    const hasProtectedSubtree = (node: Node): boolean => {
      if (
        node.getSkin() ||
        animatedNodes.has(node) ||
        node.getExtension('EXT_mesh_gpu_instancing')
      ) {
        return true;
      }
      return node.listChildren().some((child) => hasProtectedSubtree(child));
    };

    const freezeSubtree = (node: Node): void => {
      if (hasProtectedSubtree(node)) return;

      const mesh = node.getMesh();
      if (mesh) {
        const nodeParents = mesh.listParents().filter((p) => p instanceof Node);
        if (nodeParents.length > 1) {
          node.setMesh(mesh.clone());
        }
      }

      clearNodeTransform(node);
      for (const child of node.listChildren()) {
        freezeSubtree(child);
      }
    };

    for (const scene of doc.getRoot().listScenes()) {
      for (const child of scene.listChildren()) {
        freezeSubtree(child);
      }
    }
    stepsApplied.push('Freeze Transforms');
  }

  if (config.centerPivotToBase) {
    onProgress?.('Centrando pivote en la base (Y=0)...', 32);
    await doc.transform(center({ pivot: 'below' }));
    stepsApplied.push('Pivote en base (Y=0)');
  }

  if (config.joinMeshes) {
    onProgress?.('Combinando mallas por material (Join)...', 38);
    await doc.transform(join({ keepNamed: false }));
    stepsApplied.push('Combinar mallas (Join)');
  }

  if (config.deduplicateResources) {
    onProgress?.('Deduplicando materiales y texturas...', 45);
    await doc.transform(dedup());
    stepsApplied.push('Deduplicar recursos');
  }

  if (config.simplifyRatio < 0.999) {
    onProgress?.(
      `Simplificando geometría al ${Math.round(config.simplifyRatio * 100)}%...`,
      52,
    );
    await doc.transform(
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: config.simplifyRatio,
        error: 0.02,
        lockBorder: true,
      }),
    );
    stepsApplied.push(`Simplificación (${Math.round(config.simplifyRatio * 100)}%)`);
  }

  if (config.pruneOrphans) {
    onProgress?.('Eliminando datos huérfanos (Prune)...', 58);
    await doc.transform(prune());
    stepsApplied.push('Limpiar huérfanos (Prune)');
  }

  return stepsApplied;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function generateLodChain(
  baseDoc: Document,
  io: WebIO,
  lodRatios: [number, number, number],
  onProgress?: (stage: string, percent: number) => void,
): Promise<LodLevelResult[]> {
  await MeshoptSimplifier.ready;
  const results: LodLevelResult[] = [];

  for (let level = 0; level < lodRatios.length; level++) {
    const ratio = lodRatios[level];
    const pct = 82 + Math.round(((level + 1) / lodRatios.length) * 15);
    onProgress?.(`Generando LOD${level} (${Math.round(ratio * 100)}%)...`, pct);

    let levelDoc: Document;
    if (level === 0 && ratio >= 0.999) {
      levelDoc = baseDoc;
    } else {
      levelDoc = cloneDocument(baseDoc);
      if (ratio < 0.999) {
        await levelDoc.transform(
          weld(),
          simplify({
            simplifier: MeshoptSimplifier,
            ratio,
            error: 0.05,
            lockBorder: true,
          }),
          prune(),
        );
      }
    }

    const bytes = await io.writeBinary(levelDoc);
    const stats = computeDocumentStats(levelDoc, bytes.byteLength);
    results.push({
      level,
      name: `LOD${level}`,
      ratio,
      vertices: stats.vertices,
      triangles: stats.triangles,
      byteSize: stats.byteSize,
      glbBuffer: toExactArrayBuffer(bytes),
    });
  }

  return results;
}
