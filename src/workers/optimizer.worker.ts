import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { exportAssetForEngine } from '@/pipeline/exporters';
import {
  computeDocumentStats,
  generateLodChain,
  optimizeDocumentGeometry,
} from '@/pipeline/geometry';
import { optimizeDocumentTextures } from '@/pipeline/textures';
import type { WorkerRequest, WorkerResponse } from '@/types/scene';

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
}

const workerSelf = self as unknown as WorkerScopeLike;

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

workerSelf.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;

  if (req.type === 'ping') {
    const response: WorkerResponse = {
      id: req.id,
      type: 'pong',
      timestamp: Date.now(),
    };
    workerSelf.postMessage(response);
    return;
  }

  if (req.type === 'check-capabilities') {
    const start = performance.now();
    try {
      await MeshoptSimplifier.ready;
      const meshoptReady = MeshoptSimplifier.supported;

      const doc = new Document();
      const gltfTransformReady = doc.getRoot() !== null;
      const offscreenCanvasSupported = typeof OffscreenCanvas !== 'undefined';

      const response: WorkerResponse = {
        id: req.id,
        type: 'capabilities',
        capabilities: {
          gltfTransformReady,
          meshoptReady,
          offscreenCanvasSupported,
          initTimeMs: Math.round(performance.now() - start),
        },
      };
      workerSelf.postMessage(response);
    } catch (error) {
      const response: WorkerResponse = {
        id: req.id,
        type: 'error',
        message: error instanceof Error ? error.message : 'Error al inicializar el worker 3D',
      };
      workerSelf.postMessage(response);
    }
    return;
  }

  if (req.type === 'inspect-glb') {
    try {
      await MeshoptDecoder.ready;
      const io = new WebIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

      const doc = await io.readBinary(new Uint8Array(req.buffer));
      const root = doc.getRoot();

      const response: WorkerResponse = {
        id: req.id,
        type: 'glb-inspected',
        summary: {
          byteSize: req.buffer.byteLength,
          scenes: root.listScenes().length,
          meshes: root.listMeshes().length,
          materials: root.listMaterials().length,
          textures: root.listTextures().length,
          extensions: root.listExtensionsUsed().map((ext) => ext.extensionName),
        },
      };
      workerSelf.postMessage(response);
    } catch (error) {
      const response: WorkerResponse = {
        id: req.id,
        type: 'error',
        message:
          error instanceof Error ? error.message : 'Error al inspeccionar el documento glTF 2.0',
      };
      workerSelf.postMessage(response);
    }
    return;
  }

  if (req.type === 'optimize-glb') {
    const startTime = performance.now();
    const postProgress = (stage: string, percent: number) => {
      workerSelf.postMessage({
        id: req.id,
        type: 'progress',
        stage,
        percent,
      });
    };

    try {
      postProgress('Leyendo documento glTF 2.0...', 5);
      await MeshoptDecoder.ready;
      const io = new WebIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

      const doc = await io.readBinary(new Uint8Array(req.buffer));
      const before = computeDocumentStats(doc, req.buffer.byteLength);

      const stepsApplied = await optimizeDocumentGeometry(doc, req.config, postProgress);
      const texResult = await optimizeDocumentTextures(doc, req.config, postProgress);
      if (texResult.resized > 0) {
        stepsApplied.push(`Redimensionar texturas (${texResult.resized})`);
      }

      postProgress('Empaquetando GLB optimizado...', 80);
      const mainBytes = await io.writeBinary(doc);
      const mainBuffer = toExactArrayBuffer(mainBytes);
      const after = computeDocumentStats(doc, mainBuffer.byteLength);

      const lods = req.config.generateLods
        ? await generateLodChain(doc, io, req.config.lodLevels, postProgress)
        : [];
      if (lods.length > 0) {
        stepsApplied.push(`Cadena LOD (${lods.length} niveles)`);
      }

      const transferables: Transferable[] = [mainBuffer, ...lods.map((l) => l.glbBuffer)];

      const response: WorkerResponse = {
        id: req.id,
        type: 'optimized',
        result: {
          glbBuffer: mainBuffer,
          metrics: {
            before,
            after,
            durationMs: Math.round(performance.now() - startTime),
            texturesResized: texResult.resized,
            stepsApplied,
          },
          lods,
        },
      };

      postProgress('Optimización completada', 100);
      workerSelf.postMessage(response, transferables);
    } catch (error) {
      const response: WorkerResponse = {
        id: req.id,
        type: 'error',
        message:
          error instanceof Error ? error.message : 'Error durante la optimización en el worker',
      };
      workerSelf.postMessage(response);
    }
    return;
  }

  if (req.type === 'export-engine') {
    const postProgress = (stage: string, percent: number) => {
      workerSelf.postMessage({
        id: req.id,
        type: 'progress',
        stage,
        percent,
      });
    };

    try {
      const result = await exportAssetForEngine(
        req.buffer,
        req.lodBuffers,
        req.options,
        postProgress,
      );
      workerSelf.postMessage(
        {
          id: req.id,
          type: 'exported',
          result,
        },
        [result.buffer],
      );
    } catch (error) {
      workerSelf.postMessage({
        id: req.id,
        type: 'error',
        message: error instanceof Error ? error.message : 'Error al exportar para el motor',
      });
    }
  }
};
