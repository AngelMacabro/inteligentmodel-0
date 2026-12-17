import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Compass,
  Eye,
  Focus,
  Grid,
  GripVertical,
  Loader2,
  Move3d,
  SplitSquareHorizontal,
  Sun,
  UploadCloud,
  X,
} from 'lucide-react';
import { ENVIRONMENT_PRESETS } from '@/engine/environments';
import { extractDroppedFiles, type VirtualInputFile } from '@/engine/loaders/fileResolver';
import { loadModelBundle, normalizeObjectToGlbBuffer } from '@/engine/loaders/modelLoader';
import { registerViewportEngine, unregisterViewportEngine } from '@/engine/viewportBridge';
import { ViewportEngine } from '@/engine/ViewportEngine';
import { clearOptimizationArtifacts } from '@/pipeline/optimizationStore';
import { INITIAL_IR_SUMMARY, useEditorStore } from '@/store/useEditorStore';
import type { CameraPreset, CompareMode, SceneNodeInfo, ShadingMode } from '@/types/scene';
import { workerClient } from '@/workers/workerClient';
import { cn } from '@/lib/utils';

const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'perspective', label: 'Persp' },
  { id: 'front', label: 'Frontal' },
  { id: 'right', label: 'Derecha' },
  { id: 'top', label: 'Superior' },
];

const SHADING_OPTIONS: { id: ShadingMode; label: string }[] = [
  { id: 'lit', label: 'PBR' },
  { id: 'clay', label: 'Clay' },
  { id: 'wireframe', label: 'Wire' },
  { id: 'wireframe-overlay', label: 'Wire+Lit' },
];

const DIAGNOSTIC_MODES: { id: ShadingMode; label: string; hint: string }[] = [
  { id: 'albedo', label: 'Albedo (BaseColor)', hint: 'Solo color base sin iluminación' },
  { id: 'normal', label: 'Normal Map', hint: 'Normales en espacio de vista' },
  { id: 'roughness', label: 'Roughness', hint: 'Escala de grises (canal G)' },
  { id: 'metallic', label: 'Metallic', hint: 'Escala de grises (canal B)' },
  { id: 'ao', label: 'Ambient Occlusion', hint: 'Mapa de oclusión (canal R)' },
  { id: 'uv-checker', label: 'UV Checker', hint: 'Cuadrícula para estiramiento UV' },
  {
    id: 'face-orientation',
    label: 'Orientación Caras',
    hint: 'Azul: frontal · Rojo: normal invertida',
  },
];

const COMPARE_OPTIONS: { id: CompareMode; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'split', label: 'Dividido' },
  { id: 'optimized', label: 'Optimizado' },
];

function syncVisibility(nodes: SceneNodeInfo[], engine: ViewportEngine) {
  for (const node of nodes) {
    engine.setNodeVisible(node.id, node.visible);
    if (node.children.length > 0) {
      syncVisibility(node.children, engine);
    }
  }
}

export function ViewportPanel() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViewportEngine | null>(null);
  const loadTokenRef = useRef(0);
  const dragDepthRef = useRef(0);
  const lastImportSeqRef = useRef(0);
  const lastResetSeqRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [lightingOpen, setLightingOpen] = useState(false);
  const [channelsOpen, setChannelsOpen] = useState(false);

  const shadingMode = useEditorStore((s) => s.shadingMode);
  const setShadingMode = useEditorStore((s) => s.setShadingMode);
  const showGrid = useEditorStore((s) => s.showGrid);
  const setShowGrid = useEditorStore((s) => s.setShowGrid);
  const showAxes = useEditorStore((s) => s.showAxes);
  const setShowAxes = useEditorStore((s) => s.setShowAxes);
  const lighting = useEditorStore((s) => s.lighting);
  const updateLighting = useEditorStore((s) => s.updateLighting);
  const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
  const sceneReport = useEditorStore((s) => s.sceneReport);
  const cameraCommand = useEditorStore((s) => s.cameraCommand);
  const triggerCameraCommand = useEditorStore((s) => s.triggerCameraCommand);
  const isLoadingAsset = useEditorStore((s) => s.isLoadingAsset);
  const loadingStage = useEditorStore((s) => s.loadingStage);
  const loadError = useEditorStore((s) => s.loadError);
  const setLoadingState = useEditorStore((s) => s.setLoadingState);
  const pendingImportFiles = useEditorStore((s) => s.pendingImportFiles);
  const resetSceneSeq = useEditorStore((s) => s.resetSceneSeq);
  const optimizationStatus = useEditorStore((s) => s.optimizationStatus);
  const compareMode = useEditorStore((s) => s.compareMode);
  const setCompareMode = useEditorStore((s) => s.setCompareMode);
  const splitRatio = useEditorStore((s) => s.splitRatio);
  const setSplitRatio = useEditorStore((s) => s.setSplitRatio);
  const activeLodLevel = useEditorStore((s) => s.activeLodLevel);
  const lodSummaries = useEditorStore((s) => s.lodSummaries);

  const activeDiagnostic = DIAGNOSTIC_MODES.find((m) => m.id === shadingMode);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const store = useEditorStore.getState();
    const engine = new ViewportEngine({
      container,
      onSelectNode: (nodeId) => useEditorStore.getState().setSelectedNodeId(nodeId),
      onFpsUpdate: (fps) => useEditorStore.getState().setFps(fps),
      onSceneReport: (report) => useEditorStore.getState().setSceneReport(report),
      onOptimizedSceneReport: (report) =>
        useEditorStore.getState().setOptimizedSceneReport(report),
    });

    engine.setShadingMode(store.shadingMode);
    engine.setGridVisible(store.showGrid);
    engine.setAxesVisible(store.showAxes);
    engine.setEnvironmentPreset(store.lighting.preset);
    engine.setEnvironmentRotation(store.lighting.rotationDeg);
    engine.setExposure(store.lighting.exposure);
    engine.setShadowsEnabled(store.lighting.shadowsEnabled);
    engine.setCompareMode(store.compareMode);
    engine.setSplitRatio(store.splitRatio);
    engineRef.current = engine;
    registerViewportEngine(engine);

    return () => {
      loadTokenRef.current += 1;
      unregisterViewportEngine(engine);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setShadingMode(shadingMode);
  }, [shadingMode]);

  useEffect(() => {
    engineRef.current?.setGridVisible(showGrid);
  }, [showGrid]);

  useEffect(() => {
    engineRef.current?.setAxesVisible(showAxes);
  }, [showAxes]);

  useEffect(() => {
    engineRef.current?.setEnvironmentPreset(lighting.preset);
  }, [lighting.preset]);

  useEffect(() => {
    engineRef.current?.setEnvironmentRotation(lighting.rotationDeg);
  }, [lighting.rotationDeg]);

  useEffect(() => {
    engineRef.current?.setExposure(lighting.exposure);
  }, [lighting.exposure]);

  useEffect(() => {
    engineRef.current?.setShadowsEnabled(lighting.shadowsEnabled);
  }, [lighting.shadowsEnabled]);

  useEffect(() => {
    engineRef.current?.setCompareMode(compareMode);
  }, [compareMode]);

  useEffect(() => {
    engineRef.current?.setSplitRatio(splitRatio);
  }, [splitRatio]);

  useEffect(() => {
    engineRef.current?.highlightNode(selectedNodeId);
  }, [selectedNodeId]);

  useEffect(() => {
    if (sceneReport && engineRef.current) {
      syncVisibility(sceneReport.nodes, engineRef.current);
      engineRef.current.highlightNode(selectedNodeId);
    }
  }, [sceneReport, selectedNodeId]);

  useEffect(() => {
    if (cameraCommand && engineRef.current) {
      engineRef.current.setCameraPreset(cameraCommand.preset);
    }
  }, [cameraCommand]);

  const runAssetImport = async (files: VirtualInputFile[]) => {
    const engine = engineRef.current;
    if (!engine) return;

    const token = ++loadTokenRef.current;
    const store = useEditorStore.getState();
    clearOptimizationArtifacts();
    store.resetOptimization();
    store.resetExportState();
    store.setLoadingState(true, 'Preparando archivos...', null);
    store.setIrSummary({ ...INITIAL_IR_SUMMARY, status: 'idle' });

    try {
      const asset = await loadModelBundle(files, (stage) => {
        if (loadTokenRef.current === token) {
          useEditorStore.getState().setLoadingState(true, stage, null);
        }
      });

      if (loadTokenRef.current !== token) {
        asset.revokeUrls();
        return;
      }

      useEditorStore.getState().setLoadingState(true, 'Generando IR glTF 2.0...', null);
      let glbBufferPromise: Promise<ArrayBuffer>;
      try {
        glbBufferPromise = normalizeObjectToGlbBuffer(asset.root, asset.originalGlbBuffer);
      } catch (err) {
        glbBufferPromise = Promise.reject(err);
      }

      engine.setLoadedAsset(asset);
      useEditorStore.getState().setSelectedNodeId(null);
      useEditorStore.getState().setSelectedMaterialId(null);
      useEditorStore.getState().setInspectedTexture(null);
      useEditorStore.getState().setLoadingState(false, null, null);
      useEditorStore.getState().setIrSummary({ ...INITIAL_IR_SUMMARY, status: 'building' });

      try {
        const glbBuffer = await glbBufferPromise;
        if (loadTokenRef.current !== token) return;
        const summary = await workerClient.inspectGlb(glbBuffer);
        if (loadTokenRef.current !== token) return;
        useEditorStore.getState().setIrSummary({
          status: 'ready',
          ...summary,
        });
      } catch (irErr) {
        if (loadTokenRef.current !== token) return;
        useEditorStore.getState().setIrSummary({
          ...INITIAL_IR_SUMMARY,
          status: 'error',
          error: irErr instanceof Error ? irErr.message : 'Error generando IR glTF 2.0',
        });
      }
    } catch (error) {
      if (loadTokenRef.current !== token) return;
      useEditorStore
        .getState()
        .setLoadingState(
          false,
          null,
          error instanceof Error ? error.message : 'No se pudo cargar el modelo 3D.',
        );
    }
  };

  useEffect(() => {
    if (!pendingImportFiles || pendingImportFiles.seq === lastImportSeqRef.current) return;
    lastImportSeqRef.current = pendingImportFiles.seq;
    void runAssetImport(pendingImportFiles.files);
  }, [pendingImportFiles]);

  useEffect(() => {
    if (resetSceneSeq === 0 || resetSceneSeq === lastResetSeqRef.current) return;
    lastResetSeqRef.current = resetSceneSeq;
    loadTokenRef.current += 1;
    clearOptimizationArtifacts();
    engineRef.current?.resetToCalibrationScene();
    const store = useEditorStore.getState();
    store.resetOptimization();
    store.resetExportState();
    store.setSelectedNodeId(null);
    store.setSelectedMaterialId(null);
    store.setInspectedTexture(null);
    store.setLoadingState(false, null, null);
    store.setIrSummary(INITIAL_IR_SUMMARY);
  }, [resetSceneSeq]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        useEditorStore.getState().triggerCameraCommand('frame');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDragEnter = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);

    const files = await extractDroppedFiles(event.dataTransfer);
    if (files.length > 0) {
      useEditorStore.getState().requestImportFiles(files);
    }
  };

  const handleSplitPointerDown = (event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const section = sectionRef.current;
    if (!section) return;

    const updateFromClientX = (clientX: number) => {
      const rect = section.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(0.95, Math.max(0.05, (clientX - rect.left) / rect.width));
      setSplitRatio(ratio);
    };

    const onMove = (moveEvent: PointerEvent) => updateFromClientX(moveEvent.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <section
      ref={sectionRef}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-full w-full overflow-hidden bg-zinc-950"
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Línea divisoria interactiva en modo Split */}
      {optimizationStatus === 'done' && compareMode === 'split' && (
        <>
          <div
            style={{ left: `${splitRatio * 100}%` }}
            onPointerDown={handleSplitPointerDown}
            title="Arrastra para comparar Original vs Optimizado"
            className="absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 cursor-ew-resize bg-indigo-400/90 shadow-[0_0_8px_rgba(99,102,241,0.8)]"
          >
            <div className="absolute top-1/2 left-1/2 flex h-9 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-indigo-400 bg-zinc-900/95 text-indigo-300 shadow-md">
              <GripVertical className="h-3.5 w-3.5" />
            </div>
          </div>

          <div className="pointer-events-none absolute top-14 left-3 z-10 rounded bg-zinc-900/80 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 ring-1 ring-zinc-700 backdrop-blur">
            Original
          </div>
          <div className="pointer-events-none absolute top-14 right-3 z-10 rounded bg-indigo-950/85 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 ring-1 ring-indigo-500/40 backdrop-blur">
            Optimizado{lodSummaries.length > 0 ? ` · LOD${activeLodLevel}` : ''}
          </div>
        </>
      )}

      {/* Barra superior izquierda: Vistas de cámara */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-zinc-800/90 bg-zinc-900/85 p-1 backdrop-blur">
          <Compass className="mx-1.5 h-3.5 w-3.5 text-zinc-400" />
          {CAMERA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => triggerCameraCommand(preset.id)}
              className="rounded px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
            >
              {preset.label}
            </button>
          ))}
          <div className="mx-0.5 h-3.5 w-px bg-zinc-700" />
          <button
            type="button"
            onClick={() => triggerCameraCommand('frame')}
            title="Encuadrar escena (F)"
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20"
          >
            <Focus className="h-3 w-3" />
            <span>Encuadrar [F]</span>
          </button>
        </div>
      </div>

      {/* Barra superior derecha: Modos de sombreado + canales + guías + IBL */}
      <div className="pointer-events-none absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-800/90 bg-zinc-900/85 p-1 backdrop-blur">
          {SHADING_OPTIONS.map((opt) => {
            const active = shadingMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setShadingMode(opt.id);
                  setChannelsOpen(false);
                }}
                className={cn(
                  'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-zinc-300 hover:bg-zinc-800 hover:text-white',
                )}
              >
                {opt.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setChannelsOpen((v) => !v);
              setLightingOpen(false);
            }}
            title="Modos de diagnóstico por canal PBR, UV Checker y Orientación de Caras"
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors',
              activeDiagnostic || channelsOpen
                ? 'bg-indigo-600 text-white'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white',
            )}
          >
            <Eye className="h-3 w-3" />
            <span>Canales</span>
          </button>

          <div className="mx-0.5 h-3.5 w-px bg-zinc-700" />
          <button
            type="button"
            onClick={() => setShowGrid(!showGrid)}
            title="Mostrar / ocultar grilla métrica"
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors',
              showGrid
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300',
            )}
          >
            <Grid className="h-3 w-3" />
            <span>Grilla</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAxes(!showAxes)}
            title="Mostrar / ocultar ejes XYZ"
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors',
              showAxes
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300',
            )}
          >
            <Move3d className="h-3 w-3" />
            <span>Ejes</span>
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-zinc-700" />
          <button
            type="button"
            onClick={() => {
              setLightingOpen((v) => !v);
              setChannelsOpen(false);
            }}
            title="Configurar entorno IBL, exposición y sombras"
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors',
              lightingOpen
                ? 'bg-indigo-600 text-white'
                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white',
            )}
          >
            <Sun className="h-3 w-3" />
            <span>IBL</span>
          </button>
        </div>

        {/* Popover de canales de diagnóstico */}
        {channelsOpen && (
          <div className="pointer-events-auto w-64 space-y-1 rounded-lg border border-zinc-800 bg-zinc-900/95 p-2 text-xs shadow-xl backdrop-blur">
            <div className="flex items-center justify-between px-1 pb-1">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                Diagnóstico Visual
              </span>
              <button
                type="button"
                onClick={() => setChannelsOpen(false)}
                className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {DIAGNOSTIC_MODES.map((mode) => {
              const active = shadingMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    setShadingMode(mode.id);
                    setChannelsOpen(false);
                  }}
                  className={cn(
                    'flex w-full flex-col rounded-md px-2.5 py-1.5 text-left transition-colors',
                    active
                      ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                      : 'text-zinc-300 hover:bg-zinc-800',
                  )}
                >
                  <span className="text-[11px] font-medium">{mode.label}</span>
                  <span className="text-[10px] text-zinc-400">{mode.hint}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Popover IBL */}
        {lightingOpen && (
          <div className="pointer-events-auto w-64 space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/95 p-3 text-xs shadow-xl backdrop-blur">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                Iluminación PBR (IBL)
              </span>
              <button
                type="button"
                onClick={() => setLightingOpen(false)}
                className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {ENVIRONMENT_PRESETS.map((env) => (
                <button
                  key={env.id}
                  type="button"
                  onClick={() => updateLighting({ preset: env.id })}
                  className={cn(
                    'rounded border px-2 py-1 text-[11px] font-medium transition-colors',
                    lighting.preset === env.id
                      ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200',
                  )}
                >
                  {env.label}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-zinc-400">Rotación entorno</span>
                <span className="font-mono text-zinc-200">{lighting.rotationDeg}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={5}
                value={lighting.rotationDeg}
                onChange={(e) => updateLighting({ rotationDeg: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-zinc-400">Exposición</span>
                <span className="font-mono text-zinc-200">{lighting.exposure.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.05}
                value={lighting.exposure}
                onChange={(e) => updateLighting({ exposure: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between text-[11px] text-zinc-300">
              <span>Sombras direccionales</span>
              <input
                type="checkbox"
                checked={lighting.shadowsEnabled}
                onChange={(e) => updateLighting({ shadowsEnabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-indigo-500"
              />
            </label>
          </div>
        )}
      </div>

      {/* Selector flotante Antes / Después cuando hay resultado optimizado */}
      {optimizationStatus === 'done' && (
        <div className="pointer-events-auto absolute bottom-12 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/90 p-1 shadow-xl backdrop-blur">
          <SplitSquareHorizontal className="mx-1.5 h-3.5 w-3.5 text-indigo-400" />
          {COMPARE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCompareMode(opt.id)}
              className={cn(
                'rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                compareMode === opt.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-300 hover:bg-zinc-800 hover:text-white',
              )}
            >
              {opt.label}
            </button>
          ))}
          {lodSummaries.length > 0 && (
            <span className="ml-1 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
              LOD{activeLodLevel}
            </span>
          )}
        </div>
      )}

      {/* Badge indicador de modo diagnóstico activo */}
      {activeDiagnostic && (
        <div className="pointer-events-auto absolute bottom-3 right-3 z-10 flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-zinc-900/90 px-3 py-1.5 text-[11px] shadow-lg backdrop-blur">
          <span className="font-semibold text-indigo-200">{activeDiagnostic.label}</span>
          <span className="hidden text-zinc-400 sm:inline">· {activeDiagnostic.hint}</span>
          <button
            type="button"
            onClick={() => setShadingMode('lit')}
            className="rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-500"
          >
            Volver a PBR
          </button>
        </div>
      )}

      {/* Overlay de Drag & Drop */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-indigo-400 bg-zinc-950/85 backdrop-blur-sm">
          <UploadCloud className="mb-3 h-10 w-10 text-indigo-400" />
          <p className="text-sm font-semibold text-zinc-100">
            Suelta modelos 3D, carpetas o archivos .zip
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Formatos compatibles: .glb, .gltf, .fbx, .obj + .mtl, .stl
          </p>
        </div>
      )}

      {/* Overlay de carga */}
      {isLoadingAsset && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-zinc-950/75 backdrop-blur-xs">
          <Loader2 className="mb-2 h-8 w-8 animate-spin text-indigo-400" />
          <p className="text-xs font-medium text-zinc-200">
            {loadingStage || 'Cargando modelo 3D...'}
          </p>
        </div>
      )}

      {/* Toast de error de carga */}
      {loadError && (
        <div className="absolute bottom-12 left-3 z-30 flex max-w-md items-start gap-2 rounded-lg border border-rose-500/40 bg-zinc-900/95 p-3 text-xs text-rose-200 shadow-lg backdrop-blur">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <div className="flex-1">
            <div className="font-semibold text-rose-300">Error al importar modelo</div>
            <p className="mt-0.5 text-[11px] text-zinc-300">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => setLoadingState(false, null, null)}
            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Pie del viewport */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-md border border-zinc-800/80 bg-zinc-900/80 px-2.5 py-1 text-[11px] text-zinc-400 backdrop-blur">
        {sceneReport && sceneReport.sourceFormat !== 'demo'
          ? `${sceneReport.assetName}.${sceneReport.sourceFormat} · Click para seleccionar · Arrastra otro modelo para reemplazar`
          : 'Arrastra un modelo (.glb, .gltf, .fbx, .obj, .stl o .zip) aquí · Click para seleccionar · [F] Encuadrar'}
      </div>
    </section>
  );
}
