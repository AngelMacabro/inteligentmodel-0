import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  Focus,
  Image as ImageIcon,
  Info,
  Loader2,
  Palette,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { viewportBridge } from '@/engine/viewportBridge';
import { runSceneHealthAudit } from '@/pipeline/audit';
import { ENGINE_EXPORT_PROFILES, EXPORT_TARGET_LIST } from '@/pipeline/exporters/profiles';
import {
  clearOptimizationArtifacts,
  getLodGlbBuffer,
  getOptimizedGlbBuffer,
  setOptimizationArtifacts,
} from '@/pipeline/optimizationStore';
import { useEditorStore } from '@/store/useEditorStore';
import type {
  ExportPackageMode,
  InspectorTab,
  MaterialInfo,
  OptimizationPreset,
  SceneNodeInfo,
  TextureSlot,
} from '@/types/scene';
import { workerClient } from '@/workers/workerClient';
import { cn } from '@/lib/utils';

const TABS: { id: InspectorTab; label: string; icon: typeof Box }[] = [
  { id: 'scene', label: 'Escena', icon: Box },
  { id: 'materials', label: 'Materiales', icon: Palette },
  { id: 'health', label: 'Auditoría', icon: Activity },
  { id: 'optimize', label: 'Optimizar', icon: SlidersHorizontal },
  { id: 'export', label: 'Exportar', icon: Download },
];

const TEXTURE_SLOTS: { slot: TextureSlot; label: string }[] = [
  { slot: 'baseColor', label: 'Base Color' },
  { slot: 'normal', label: 'Normal Map' },
  { slot: 'roughness', label: 'Roughness' },
  { slot: 'metallic', label: 'Metallic' },
  { slot: 'ao', label: 'Ambient Occ.' },
  { slot: 'emissive', label: 'Emissive' },
];

function findNodeById(nodes: SceneNodeInfo[], id: string | null): SceneNodeInfo | null {
  if (!id) return null;
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = findNodeById(node.children, id);
    if (found) return found;
  }
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDeltaPct(before: number, after: number): string {
  if (before <= 0) return '0%';
  const pct = Math.round(((before - after) / before) * 100);
  if (pct > 0) return `-${pct}%`;
  if (pct < 0) return `+${Math.abs(pct)}%`;
  return '0%';
}

export function InspectorPanel() {
  const activeTab = useEditorStore((s) => s.activeTab);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const sceneReport = useEditorStore((s) => s.sceneReport);
  const optimizedSceneReport = useEditorStore((s) => s.optimizedSceneReport);
  const irSummary = useEditorStore((s) => s.irSummary);
  const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useEditorStore((s) => s.setSelectedNodeId);
  const selectedMaterialId = useEditorStore((s) => s.selectedMaterialId);
  const setSelectedMaterialId = useEditorStore((s) => s.setSelectedMaterialId);
  const setInspectedTexture = useEditorStore((s) => s.setInspectedTexture);
  const optimizationConfig = useEditorStore((s) => s.optimizationConfig);
  const applyOptimizationPreset = useEditorStore((s) => s.applyOptimizationPreset);
  const updateOptimizationConfig = useEditorStore((s) => s.updateOptimizationConfig);
  const optimizationStatus = useEditorStore((s) => s.optimizationStatus);
  const optimizationProgress = useEditorStore((s) => s.optimizationProgress);
  const optimizationError = useEditorStore((s) => s.optimizationError);
  const optimizationMetrics = useEditorStore((s) => s.optimizationMetrics);
  const lodSummaries = useEditorStore((s) => s.lodSummaries);
  const activeLodLevel = useEditorStore((s) => s.activeLodLevel);
  const setActiveLodLevel = useEditorStore((s) => s.setActiveLodLevel);
  const setCompareMode = useEditorStore((s) => s.setCompareMode);
  const setOptimizationState = useEditorStore((s) => s.setOptimizationState);
  const resetOptimization = useEditorStore((s) => s.resetOptimization);
  const exportTarget = useEditorStore((s) => s.exportTarget);
  const setExportTarget = useEditorStore((s) => s.setExportTarget);
  const exportPackageMode = useEditorStore((s) => s.exportPackageMode);
  const exportUseOptimized = useEditorStore((s) => s.exportUseOptimized);
  const exportIncludeLods = useEditorStore((s) => s.exportIncludeLods);
  const exportSelectedLod = useEditorStore((s) => s.exportSelectedLod);
  const exportExtractTextures = useEditorStore((s) => s.exportExtractTextures);
  const exportBakeUnrealScaleCm = useEditorStore((s) => s.exportBakeUnrealScaleCm);
  const exportStatus = useEditorStore((s) => s.exportStatus);
  const exportProgress = useEditorStore((s) => s.exportProgress);
  const exportError = useEditorStore((s) => s.exportError);
  const lastExportReport = useEditorStore((s) => s.lastExportReport);
  const lastExportFileName = useEditorStore((s) => s.lastExportFileName);
  const updateExportSettings = useEditorStore((s) => s.updateExportSettings);
  const setExportState = useEditorStore((s) => s.setExportState);

  const textureUploadRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadTargetRef = useRef<{ materialId: string; slot: TextureSlot } | null>(null);

  const [auditSourcePref, setAuditSourcePref] = useState<'optimized' | 'original'>('optimized');

  const selectedNode = sceneReport ? findNodeById(sceneReport.nodes, selectedNodeId) : null;
  const exportProfile = ENGINE_EXPORT_PROFILES[exportTarget];

  const hasOptimizedReport = optimizedSceneReport !== null;
  const activeAuditSource = hasOptimizedReport ? auditSourcePref : 'original';

  const originalAuditIssues = useMemo(
    () => (sceneReport ? runSceneHealthAudit(sceneReport, exportTarget) : []),
    [sceneReport, exportTarget],
  );
  const optimizedAuditIssues = useMemo(
    () => (optimizedSceneReport ? runSceneHealthAudit(optimizedSceneReport, exportTarget) : []),
    [optimizedSceneReport, exportTarget],
  );

  const auditIssues =
    activeAuditSource === 'optimized' ? optimizedAuditIssues : originalAuditIssues;

  const originalProblemCount = originalAuditIssues.filter((i) => i.severity !== 'info').length;
  const optimizedProblemCount = optimizedAuditIssues.filter((i) => i.severity !== 'info').length;
  const resolvedCount = hasOptimizedReport
    ? Math.max(0, originalProblemCount - optimizedProblemCount)
    : 0;

  const errorCount = auditIssues.filter((i) => i.severity === 'error').length;
  const warningCount = auditIssues.filter((i) => i.severity === 'warning').length;
  const infoCount = auditIssues.filter((i) => i.severity === 'info').length;

  const triggerTextureUpload = (materialId: string, slot: TextureSlot) => {
    pendingUploadTargetRef.current = { materialId, slot };
    textureUploadRef.current?.click();
  };

  const handleTextureFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const target = pendingUploadTargetRef.current;
    event.target.value = '';
    if (file && target) {
      void viewportBridge.replaceMaterialTexture(target.materialId, target.slot, file);
    }
    pendingUploadTargetRef.current = null;
  };

  const handleRunOptimization = async () => {
    const store = useEditorStore.getState();
    store.setWorkerState('busy');
    setOptimizationState({
      optimizationStatus: 'running',
      optimizationProgress: { stage: 'Preparando escena glTF 2.0...', percent: 2 },
      optimizationError: null,
    });

    try {
      const glbBuffer = await viewportBridge.exportCurrentOriginalGlb();
      const result = await workerClient.optimizeGlb(
        glbBuffer,
        optimizationConfig,
        (stage, percent) => {
          useEditorStore.getState().setOptimizationState({
            optimizationProgress: { stage, percent },
          });
        },
      );

      setOptimizationArtifacts(result.glbBuffer, result.lods);
      await viewportBridge.setOptimizedGlbBuffer(result.glbBuffer);

      setActiveLodLevel(0);
      setCompareMode('split');
      setOptimizationState({
        optimizationStatus: 'done',
        optimizationProgress: null,
        optimizationError: null,
        optimizationMetrics: result.metrics,
        lodSummaries: result.lods.map(({ glbBuffer: _ignored, ...summary }) => summary),
      });
      useEditorStore.getState().setWorkerState('ready');
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        useEditorStore.getState().setWorkerState('ready');
        setOptimizationState({
          optimizationStatus: 'idle',
          optimizationProgress: null,
          optimizationError: null,
        });
        return;
      }

      useEditorStore.getState().setWorkerState('ready');
      setOptimizationState({
        optimizationStatus: 'error',
        optimizationProgress: null,
        optimizationError:
          error instanceof Error ? error.message : 'Error inesperado al optimizar el modelo.',
      });
    }
  };

  const handleCancelOptimization = () => {
    workerClient.cancelActiveJobs();
    useEditorStore.getState().setWorkerState('ready');
    setOptimizationState({
      optimizationStatus: 'idle',
      optimizationProgress: null,
      optimizationError: null,
    });
  };

  const handleDiscardOptimization = () => {
    clearOptimizationArtifacts();
    viewportBridge.clearOptimizedAsset();
    resetOptimization();
  };

  const handleSelectLod = async (level: number) => {
    const lodBuf = getLodGlbBuffer(level);
    if (!lodBuf) return;
    await viewportBridge.setOptimizedGlbBuffer(lodBuf);
    setActiveLodLevel(level);
    if (useEditorStore.getState().compareMode === 'original') {
      setCompareMode('split');
    }
  };

  const triggerBlobDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleRunExport = async () => {
    const store = useEditorStore.getState();
    store.setWorkerState('busy');
    setExportState({
      exportStatus: 'running',
      exportProgress: { stage: 'Preparando geometría y texturas...', percent: 5 },
      exportError: null,
    });

    try {
      const canUseOptimized = optimizationStatus === 'done' && exportUseOptimized;
      const selectedLod = canUseOptimized && lodSummaries.length > 0 ? exportSelectedLod : 0;
      const lodSpecificBuf = selectedLod > 0 ? getLodGlbBuffer(selectedLod) : null;
      const optBuffer = canUseOptimized ? (lodSpecificBuf ?? getOptimizedGlbBuffer()) : null;
      const mainBuffer = optBuffer ?? (await viewportBridge.exportCurrentOriginalGlb());

      const lodBuffers: { level: number; buffer: ArrayBuffer }[] = [];
      if (canUseOptimized && selectedLod === 0 && exportPackageMode === 'zip' && exportIncludeLods) {
        for (const lod of lodSummaries) {
          const buf = getLodGlbBuffer(lod.level);
          if (buf) {
            lodBuffers.push({ level: lod.level, buffer: buf });
          }
        }
      }

      const result = await workerClient.exportForEngine(
        mainBuffer,
        lodBuffers,
        {
          target: exportTarget,
          assetName: sceneReport?.assetName || 'Model_3D',
          packageMode: exportPackageMode,
          useOptimized: canUseOptimized,
          includeLods: exportIncludeLods && lodBuffers.length > 0,
          selectedLodLevel: selectedLod,
          extractEngineTextures: exportExtractTextures,
          bakeUnrealScaleCm: exportBakeUnrealScaleCm,
          directxMaterialNames:
            sceneReport?.materials
              .filter((m) => m.normalConvention === 'directx')
              .map((m) => m.name) ?? [],
        },
        (stage, percent) => {
          useEditorStore.getState().setExportState({
            exportProgress: { stage, percent },
          });
        },
      );

      triggerBlobDownload(new Blob([result.buffer], { type: result.mimeType }), result.fileName);

      useEditorStore.getState().setWorkerState('ready');
      setExportState({
        exportStatus: 'done',
        exportProgress: null,
        exportError: null,
        lastExportReport: result.report,
        lastExportFileName: result.fileName,
      });
    } catch (error) {
      useEditorStore.getState().setWorkerState('ready');
      setExportState({
        exportStatus: 'error',
        exportProgress: null,
        exportError:
          error instanceof Error ? error.message : 'Error inesperado al exportar el modelo.',
      });
    }
  };

  const handleDownloadSingleLod = (level: number, lodName: string) => {
    const lodBuf = getLodGlbBuffer(level);
    if (!lodBuf) return;
    const stem = (sceneReport?.assetName || 'Model_3D').replace(/[^a-zA-Z0-9_-]+/g, '_');
    triggerBlobDownload(new Blob([lodBuf], { type: 'model/gltf-binary' }), `${stem}_${lodName}.glb`);
  };

  const handleDownloadJsonReport = () => {
    if (!lastExportReport) return;
    const json = JSON.stringify(lastExportReport, null, 2);
    const stem = (sceneReport?.assetName || 'model').replace(/[^a-zA-Z0-9_-]+/g, '_');
    triggerBlobDownload(
      new Blob([json], { type: 'application/json' }),
      `${stem}_${exportTarget}_report.json`,
    );
  };

  return (
    <aside className="flex h-full flex-col bg-zinc-950">
      <input
        ref={textureUploadRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        onChange={handleTextureFileSelected}
        className="hidden"
      />

      {/* Navegación por pestañas */}
      <div className="flex shrink-0 border-b border-zinc-800 bg-zinc-950 px-1 pt-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1 border-b-2 px-1.5 py-2 text-[11px] font-medium transition-colors',
                active
                  ? 'border-indigo-500 text-indigo-300'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Contenido de pestaña */}
      <div className="flex-1 overflow-y-auto p-3 text-xs">
        {activeTab === 'scene' && sceneReport && (
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Archivo y Origen
              </h3>
              <div className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Asset:</span>
                  <span className="max-w-40 truncate font-medium text-zinc-200">
                    {sceneReport.assetName}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Formato / Tamaño:</span>
                  <span className="font-mono text-zinc-200 uppercase">
                    {sceneReport.sourceFormat}
                    {sceneReport.fileSizeBytes > 0
                      ? ` · ${formatBytes(sceneReport.fileSizeBytes)}`
                      : ''}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Resumen de Geometría
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <MetricCard label="Vértices" value={sceneReport.totalVertices.toLocaleString()} />
                <MetricCard
                  label="Triángulos"
                  value={sceneReport.totalTriangles.toLocaleString()}
                />
                <MetricCard label="Mallas" value={String(sceneReport.meshCount)} />
                <MetricCard label="Draw Calls est." value={String(sceneReport.drawCallEstimate)} />
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Representación Intermedia (glTF 2.0 IR)
              </h3>
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 text-[11px]">
                {irSummary.status === 'idle' && (
                  <p className="text-zinc-500">
                    Importa un modelo para construir y verificar el documento glTF 2.0 en el Worker.
                  </p>
                )}
                {irSummary.status === 'building' && (
                  <div className="flex items-center gap-2 text-indigo-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Inspeccionando grafo glTF-Transform en Worker...</span>
                  </div>
                )}
                {irSummary.status === 'ready' && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-emerald-300">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        IR Verificado
                      </span>
                      <span className="font-mono">{formatBytes(irSummary.byteSize)}</span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Mallas / Materiales / Texturas:</span>
                      <span className="font-mono text-zinc-200">
                        {irSummary.meshes} / {irSummary.materials} / {irSummary.textures}
                      </span>
                    </div>
                    {irSummary.extensions.length > 0 && (
                      <div className="pt-1 text-[10px] text-zinc-500">
                        Ext.: {irSummary.extensions.join(', ')}
                      </div>
                    )}
                  </div>
                )}
                {irSummary.status === 'error' && (
                  <div className="flex items-start gap-1.5 text-rose-300">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{irSummary.error || 'No se pudo inspeccionar el IR'}</span>
                  </div>
                )}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Bounding Box (metros)
              </h3>
              <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 font-mono text-[11px] text-zinc-300">
                <div className="flex justify-between py-0.5">
                  <span className="text-zinc-500">Dimensiones (X × Y × Z):</span>
                  <span>
                    {sceneReport.boundingBox.size[0]} × {sceneReport.boundingBox.size[1]} ×{' '}
                    {sceneReport.boundingBox.size[2]} m
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-zinc-500">Centro:</span>
                  <span>
                    ({sceneReport.boundingBox.center[0]}, {sceneReport.boundingBox.center[1]},{' '}
                    {sceneReport.boundingBox.center[2]})
                  </span>
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Nodo Seleccionado
              </h3>
              {selectedNode ? (
                <div className="space-y-2 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-indigo-200">
                      {selectedNode.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => viewportBridge.frameNode(selectedNode.id)}
                        title="Enfocar este nodo en el viewport"
                        className="inline-flex items-center gap-1 rounded bg-indigo-600/30 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200 hover:bg-indigo-600/50"
                      >
                        <Focus className="h-3 w-3" />
                        <span>Enfocar</span>
                      </button>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {selectedNode.type}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between text-zinc-400">
                      <span>Vértices / Triángulos:</span>
                      <span className="font-mono text-zinc-200">
                        {selectedNode.vertexCount.toLocaleString()} /{' '}
                        {selectedNode.triangleCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Escala local:</span>
                      <span
                        className={cn(
                          'font-mono',
                          selectedNode.hasNegativeScale
                            ? 'text-rose-300'
                            : selectedNode.hasNonUniformScale
                              ? 'text-amber-300'
                              : 'text-zinc-200',
                        )}
                      >
                        ({selectedNode.scale[0]}, {selectedNode.scale[1]}, {selectedNode.scale[2]})
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Materiales asignados:</span>
                      <span className="font-mono text-zinc-200">
                        {selectedNode.materialIds.length}
                      </span>
                    </div>
                  </div>

                  {selectedNode.attributes && (
                    <div className="border-t border-indigo-500/20 pt-2">
                      <div className="mb-1.5 text-[10px] font-semibold text-zinc-400 uppercase">
                        Atributos de Geometría
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <AttrBadge label="Normals" present={selectedNode.attributes.hasNormals} />
                        <AttrBadge label="UV0" present={selectedNode.attributes.hasUV0} />
                        <AttrBadge label="UV1" present={selectedNode.attributes.hasUV1} />
                        <AttrBadge label="Tangents" present={selectedNode.attributes.hasTangents} />
                        <AttrBadge
                          label="VertexColors"
                          present={selectedNode.attributes.hasVertexColors}
                        />
                        <AttrBadge label="Skinning" present={selectedNode.attributes.hasSkinning} />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-zinc-800 p-3 text-center text-zinc-500">
                  Haz click en un objeto del viewport o del Outliner para ver sus atributos.
                </p>
              )}
            </div>
          </div>
        )}

        {activeTab === 'materials' && sceneReport && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Materiales PBR ({sceneReport.materials.length})
              </h3>
              <span className="text-[11px] text-emerald-400">Edición en vivo</span>
            </div>

            {sceneReport.materials.map((mat) => {
              const selected = selectedMaterialId === mat.id;
              return (
                <MaterialCard
                  key={mat.id}
                  material={mat}
                  selected={selected}
                  onSelect={() => setSelectedMaterialId(selected ? null : mat.id)}
                  onInspectTexture={(tex) =>
                    setInspectedTexture({
                      materialId: mat.id,
                      materialName: mat.name,
                      texture: tex,
                    })
                  }
                  onUploadTexture={(slot) => triggerTextureUpload(mat.id, slot)}
                  onRemoveTexture={(slot) => viewportBridge.removeMaterialTexture(mat.id, slot)}
                />
              );
            })}
          </div>
        )}

        {activeTab === 'health' && sceneReport && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Auditoría ({exportProfile.shortName})
              </h3>
              <div className="flex items-center gap-1 font-mono text-[10px]">
                {errorCount > 0 && (
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                    {errorCount} err
                  </span>
                )}
                {warningCount > 0 && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                    {warningCount} adv
                  </span>
                )}
                {infoCount > 0 && (
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-300">
                    {infoCount} info
                  </span>
                )}
              </div>
            </div>

            {hasOptimizedReport && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/60 p-1 text-[11px]">
                  <span className="px-2 text-zinc-400">Inspeccionando:</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setAuditSourcePref('optimized')}
                      className={cn(
                        'rounded px-2 py-0.5 font-medium transition-colors',
                        activeAuditSource === 'optimized'
                          ? 'bg-indigo-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      Optimizado{lodSummaries.length > 0 ? ` (LOD${activeLodLevel})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuditSourcePref('original')}
                      className={cn(
                        'rounded px-2 py-0.5 font-medium transition-colors',
                        activeAuditSource === 'original'
                          ? 'bg-zinc-700 text-white'
                          : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      Original
                    </button>
                  </div>
                </div>

                {resolvedCount > 0 && activeAuditSource === 'optimized' && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {resolvedCount} advertencia(s)/error(es) resuelto(s) tras optimizar.
                    </span>
                  </div>
                )}
              </div>
            )}

            {auditIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Sin problemas detectados para {exportProfile.shortName}.</span>
              </div>
            ) : (
              auditIssues.map((issue) => {
                const clickable =
                  activeAuditSource === 'original' &&
                  Boolean(issue.targetNodeId || issue.targetMaterialId);
                return (
                  <div
                    key={issue.id}
                    onClick={() => {
                      if (!clickable) return;
                      if (issue.targetNodeId) {
                        setSelectedNodeId(issue.targetNodeId);
                        viewportBridge.frameNode(issue.targetNodeId);
                      } else if (issue.targetMaterialId) {
                        setSelectedMaterialId(issue.targetMaterialId);
                        setActiveTab('materials');
                      }
                    }}
                    className={cn(
                      'rounded-lg border p-2.5 transition-colors',
                      clickable && 'cursor-pointer hover:brightness-110',
                      issue.severity === 'error' && 'border-rose-500/40 bg-rose-500/10',
                      issue.severity === 'warning' && 'border-amber-500/40 bg-amber-500/10',
                      issue.severity === 'info' && 'border-sky-500/30 bg-sky-500/10',
                    )}
                  >
                    <div className="mb-1 flex items-center gap-1.5 font-semibold text-zinc-100">
                      {issue.severity === 'info' && (
                        <Info className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      )}
                      {issue.severity === 'warning' && (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      )}
                      {issue.severity === 'error' && (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      )}
                      <span>{issue.title}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-zinc-300">{issue.description}</p>
                    {issue.suggestion && (
                      <p className="mt-1.5 text-[11px] text-zinc-400">
                        Sugerencia: {issue.suggestion}
                      </p>
                    )}
                    {clickable && (
                      <p className="mt-1 text-[10px] font-medium text-indigo-300">
                        Click para localizar {issue.targetNodeId ? 'el nodo' : 'el material'} →
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'optimize' && (
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Presets de Optimización
              </h3>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'mobile-vr', label: 'Mobile / VR' },
                    { id: 'web', label: 'Web' },
                    { id: 'desktop-console', label: 'Desktop' },
                  ] as { id: Exclude<OptimizationPreset, 'custom'>; label: string }[]
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={optimizationStatus === 'running'}
                    onClick={() => applyOptimizationPreset(preset.id)}
                    className={cn(
                      'rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors',
                      optimizationConfig.preset === preset.id
                        ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700',
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
              <ToggleRow
                label="Soldar vértices duplicados (Weld)"
                checked={optimizationConfig.weldVertices}
                onChange={(v) => updateOptimizationConfig({ weldVertices: v })}
              />
              <ToggleRow
                label="Aplicar transformaciones (Freeze)"
                checked={optimizationConfig.freezeTransforms}
                onChange={(v) => updateOptimizationConfig({ freezeTransforms: v })}
              />
              <ToggleRow
                label="Centrar pivote en base (Y=0)"
                checked={optimizationConfig.centerPivotToBase}
                onChange={(v) => updateOptimizationConfig({ centerPivotToBase: v })}
              />
              <ToggleRow
                label="Combinar mallas por material (Join)"
                checked={optimizationConfig.joinMeshes}
                onChange={(v) => updateOptimizationConfig({ joinMeshes: v })}
              />
              <ToggleRow
                label="Deduplicar materiales y texturas"
                checked={optimizationConfig.deduplicateResources}
                onChange={(v) => updateOptimizationConfig({ deduplicateResources: v })}
              />
              <ToggleRow
                label="Eliminar huérfanos (Prune)"
                checked={optimizationConfig.pruneOrphans}
                onChange={(v) => updateOptimizationConfig({ pruneOrphans: v })}
              />
              <ToggleRow
                label="Generar cadena LOD0 / LOD1 / LOD2"
                checked={optimizationConfig.generateLods}
                onChange={(v) => updateOptimizationConfig({ generateLods: v })}
              />
            </div>

            <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300">Ratio de simplificación</span>
                  <span className="font-mono text-indigo-300">
                    {Math.round(optimizationConfig.simplifyRatio * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={optimizationConfig.simplifyRatio}
                  onChange={(e) =>
                    updateOptimizationConfig({ simplifyRatio: parseFloat(e.target.value) })
                  }
                  className="w-full accent-indigo-500"
                />
              </div>

              <div className="space-y-1.5 border-t border-zinc-800/70 pt-2">
                <ToggleRow
                  label="Normalizar tamaño máximo (m)"
                  checked={optimizationConfig.targetMaxSizeMeters !== null}
                  onChange={(enabled) =>
                    updateOptimizationConfig({ targetMaxSizeMeters: enabled ? 1.0 : null })
                  }
                />
                {optimizationConfig.targetMaxSizeMeters !== null && (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex gap-1">
                      {[0.5, 1.0, 2.0].map((presetM) => (
                        <button
                          key={presetM}
                          type="button"
                          onClick={() =>
                            updateOptimizationConfig({ targetMaxSizeMeters: presetM })
                          }
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[10px]',
                            optimizationConfig.targetMaxSizeMeters === presetM
                              ? 'bg-indigo-600 text-white'
                              : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700',
                          )}
                        >
                          {presetM}m
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min={0.05}
                      max={100}
                      step={0.05}
                      value={optimizationConfig.targetMaxSizeMeters}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!Number.isNaN(val) && val > 0) {
                          updateOptimizationConfig({ targetMaxSizeMeters: val });
                        }
                      }}
                      className="w-20 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-right font-mono text-zinc-200"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-300">Resolución máxima texturas</span>
                <select
                  value={optimizationConfig.maxTextureSize}
                  onChange={(e) =>
                    updateOptimizationConfig({
                      maxTextureSize: Number(e.target.value) as 512 | 1024 | 2048 | 4096,
                    })
                  }
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-200"
                >
                  <option value={512}>512 px</option>
                  <option value={1024}>1024 px</option>
                  <option value={2048}>2048 px</option>
                  <option value={4096}>4096 px</option>
                </select>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-300">Formato de textura</span>
                <select
                  value={optimizationConfig.textureFormat}
                  onChange={(e) =>
                    updateOptimizationConfig({
                      textureFormat: e.target.value as 'webp' | 'png' | 'jpeg' | 'ktx2',
                    })
                  }
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-200"
                >
                  <option value="webp">WebP (ligero)</option>
                  <option value="jpeg">JPEG (opaco ligero)</option>
                  <option value="png">PNG (sin pérdida)</option>
                </select>
              </div>
            </div>

            {/* Botón de ejecución / progreso / cancelación */}
            {optimizationStatus === 'running' ? (
              <div className="space-y-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-indigo-200">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {optimizationProgress?.stage || 'Optimizando...'}
                  </span>
                  <span className="font-mono text-indigo-300">
                    {optimizationProgress?.percent ?? 0}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-150"
                    style={{ width: `${optimizationProgress?.percent ?? 0}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCancelOptimization}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Cancelar optimización</span>
                </button>
              </div>
            ) : (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRunOptimization()}
                  className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {optimizationStatus === 'done'
                      ? 'Re-optimizar modelo'
                      : 'Ejecutar Optimización'}
                  </span>
                </button>
                {optimizationStatus === 'done' && (
                  <button
                    type="button"
                    onClick={handleDiscardOptimization}
                    title="Descartar resultado optimizado"
                    className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {optimizationError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
                {optimizationError}
              </div>
            )}

            {/* Métricas Antes / Después */}
            {optimizationStatus === 'done' && optimizationMetrics && (
              <div className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-emerald-300 uppercase">
                    Comparativa Antes / Después
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {optimizationMetrics.durationMs} ms
                  </span>
                </div>

                <div className="space-y-1.5 text-[11px]">
                  <CompareRow
                    label="Triángulos"
                    before={optimizationMetrics.before.triangles.toLocaleString()}
                    after={optimizationMetrics.after.triangles.toLocaleString()}
                    delta={formatDeltaPct(
                      optimizationMetrics.before.triangles,
                      optimizationMetrics.after.triangles,
                    )}
                  />
                  <CompareRow
                    label="Vértices"
                    before={optimizationMetrics.before.vertices.toLocaleString()}
                    after={optimizationMetrics.after.vertices.toLocaleString()}
                    delta={formatDeltaPct(
                      optimizationMetrics.before.vertices,
                      optimizationMetrics.after.vertices,
                    )}
                  />
                  <CompareRow
                    label="Mallas"
                    before={String(optimizationMetrics.before.meshes)}
                    after={String(optimizationMetrics.after.meshes)}
                    delta={formatDeltaPct(
                      optimizationMetrics.before.meshes,
                      optimizationMetrics.after.meshes,
                    )}
                  />
                  <CompareRow
                    label="Peso GLB"
                    before={formatBytes(optimizationMetrics.before.byteSize)}
                    after={formatBytes(optimizationMetrics.after.byteSize)}
                    delta={formatDeltaPct(
                      optimizationMetrics.before.byteSize,
                      optimizationMetrics.after.byteSize,
                    )}
                  />
                  <CompareRow
                    label="VRAM est."
                    before={formatBytes(optimizationMetrics.before.estimatedVramBytes)}
                    after={formatBytes(optimizationMetrics.after.estimatedVramBytes)}
                    delta={formatDeltaPct(
                      optimizationMetrics.before.estimatedVramBytes,
                      optimizationMetrics.after.estimatedVramBytes,
                    )}
                  />
                </div>

                {lodSummaries.length > 0 && (
                  <div className="space-y-1.5 border-t border-emerald-500/20 pt-2">
                    <div className="text-[10px] font-semibold text-zinc-400 uppercase">
                      Niveles de Detalle (Click para inspeccionar)
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {lodSummaries.map((lod) => {
                        const active = activeLodLevel === lod.level;
                        return (
                          <div
                            key={lod.level}
                            role="button"
                            tabIndex={0}
                            onClick={() => void handleSelectLod(lod.level)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleSelectLod(lod.level);
                              }
                            }}
                            className={cn(
                              'cursor-pointer rounded border p-1.5 text-left transition-colors',
                              active
                                ? 'border-indigo-500 bg-indigo-600/25 text-indigo-100'
                                : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700',
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-[11px] font-bold">{lod.name}</span>
                              <button
                                type="button"
                                title={`Descargar ${lod.name}.glb directamente`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDownloadSingleLod(lod.level, lod.name);
                                }}
                                className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white"
                              >
                                <Download className="h-3 w-3" />
                              </button>
                            </div>
                            <div className="font-mono text-[10px] text-zinc-400">
                              {lod.triangles.toLocaleString()} tris
                            </div>
                            <div className="font-mono text-[9px] text-zinc-500">
                              {formatBytes(lod.byteSize)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {optimizationMetrics.stepsApplied.length > 0 && (
                  <div className="flex flex-wrap gap-1 border-t border-emerald-500/20 pt-2">
                    {optimizationMetrics.stepsApplied.map((step) => (
                      <span
                        key={step}
                        className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300"
                      >
                        ✓ {step}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'export' && (
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Motor de Destino
              </h3>
              <div className="grid grid-cols-2 gap-1.5">
                {EXPORT_TARGET_LIST.map((profile) => {
                  const active = exportTarget === profile.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      onClick={() => setExportTarget(profile.id)}
                      className={cn(
                        'rounded-md border px-2.5 py-2 text-left transition-colors',
                        active
                          ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                          : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700',
                      )}
                    >
                      <div className="text-xs font-semibold">{profile.shortName}</div>
                      <div className="text-[10px] text-zinc-400">{profile.versionLabel}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-[11px]">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
                <span className="font-semibold text-zinc-100">{exportProfile.name}</span>
                <span className="font-mono text-indigo-300">{exportProfile.recommendedFormat}</span>
              </div>

              <SpecRow label="Sistema" value={exportProfile.coordinateSystem} />
              <SpecRow
                label="Ejes"
                value={`Up ${exportProfile.upAxis} / Forward ${exportProfile.forwardAxis}`}
              />
              <SpecRow label="Escala" value={exportProfile.unitScale} />
              <SpecRow
                label="Normal Map"
                value={
                  exportProfile.normalMapConvention === 'directx'
                    ? 'DirectX (-Y, G invertido)'
                    : 'OpenGL (+Y)'
                }
              />
              <SpecRow label="Channel Packing" value={exportProfile.channelPacking} />
              <SpecRow label="LODs" value={exportProfile.lodNamingConvention} />
              <SpecRow label="Draco" value={exportProfile.dracoPolicy} />
            </div>

            <div>
              <h4 className="mb-1.5 text-[11px] font-semibold text-zinc-400 uppercase">
                Conversiones automáticas del perfil
              </h4>
              <ul className="space-y-1 text-[11px] text-zinc-300">
                {exportProfile.checklist.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5 text-[11px]">
              <div className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                Opciones de Exportación
              </div>

              <div className="flex items-center justify-between">
                <span className="text-zinc-300">Formato de entrega</span>
                <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5">
                  {(
                    [
                      { id: 'zip', label: '.zip Completo' },
                      { id: 'glb', label: '.glb Directo' },
                    ] as { id: ExportPackageMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateExportSettings({ exportPackageMode: opt.id })}
                      className={cn(
                        'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                        exportPackageMode === opt.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {optimizationStatus === 'done' ? (
                <div className="space-y-2">
                  <ToggleRow
                    label="Usar versión optimizada (Fase 3)"
                    checked={exportUseOptimized}
                    onChange={(v) => updateExportSettings({ exportUseOptimized: v })}
                  />
                  {exportUseOptimized && lodSummaries.length > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-300">Nivel LOD a exportar</span>
                      <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5">
                        {lodSummaries.map((lod) => (
                          <button
                            key={lod.level}
                            type="button"
                            onClick={() => updateExportSettings({ exportSelectedLod: lod.level })}
                            className={cn(
                              'rounded px-2 py-0.5 font-mono text-[10px] font-medium transition-colors',
                              exportSelectedLod === lod.level
                                ? 'bg-indigo-600 text-white'
                                : 'text-zinc-400 hover:text-zinc-200',
                            )}
                          >
                            {lod.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded bg-zinc-950/60 px-2 py-1 text-[10px] text-zinc-400">
                  Fuente: escena actual (con tus ediciones PBR en vivo).
                </div>
              )}

              {exportPackageMode === 'zip' && (
                <>
                  <ToggleRow
                    label="Extraer texturas empaquetadas del motor"
                    checked={exportExtractTextures}
                    onChange={(v) => updateExportSettings({ exportExtractTextures: v })}
                  />
                  {optimizationStatus === 'done' &&
                    exportUseOptimized &&
                    exportSelectedLod === 0 &&
                    lodSummaries.length > 0 && (
                      <ToggleRow
                        label={`Incluir LODs secundarios (${lodSummaries.filter((l) => l.level > 0).length} en lods/)`}
                        checked={exportIncludeLods}
                        onChange={(v) => updateExportSettings({ exportIncludeLods: v })}
                      />
                    )}
                </>
              )}

              {exportTarget === 'unreal-5' && (
                <ToggleRow
                  label="Hornear escala ×100 (cm) en nodos"
                  checked={exportBakeUnrealScaleCm}
                  onChange={(v) => updateExportSettings({ exportBakeUnrealScaleCm: v })}
                />
              )}
            </div>

            {exportStatus === 'running' ? (
              <div className="space-y-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-indigo-200">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {exportProgress?.stage || 'Exportando...'}
                  </span>
                  <span className="font-mono text-indigo-300">
                    {exportProgress?.percent ?? 0}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-150"
                    style={{ width: `${exportProgress?.percent ?? 0}%` }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunExport()}
                className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition-colors hover:bg-indigo-500"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar para {exportProfile.shortName}</span>
              </button>
            )}

            {exportError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
                {exportError}
              </div>
            )}

            {exportStatus === 'done' && lastExportReport && lastExportFileName && (
              <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Exportación completada
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {formatBytes(lastExportReport.totalByteSize)}
                  </span>
                </div>
                <div className="truncate font-mono text-[10px] text-zinc-200">
                  {lastExportFileName}
                </div>
                <div className="space-y-0.5 text-[10px] text-zinc-400">
                  <div>Archivos incluidos ({lastExportReport.filesIncluded.length}):</div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {lastExportReport.filesIncluded.map((f) => (
                      <span
                        key={f}
                        className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[9px] text-zinc-300"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadJsonReport}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                >
                  <Download className="h-3 w-3" />
                  <span>Descargar reporte JSON</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function CompareRow({
  label,
  before,
  after,
  delta,
}: {
  label: string;
  before: string;
  after: string;
  delta: string;
}) {
  const isSavings = delta.startsWith('-');
  return (
    <div className="flex items-center justify-between gap-2 rounded bg-zinc-950/60 px-2 py-1">
      <span className="text-zinc-400">{label}</span>
      <div className="flex items-center gap-1.5 font-mono">
        <span className="text-zinc-500">{before}</span>
        <span className="text-zinc-600">→</span>
        <span className="text-zinc-100">{after}</span>
        <span
          className={cn(
            'rounded px-1 py-0.2 text-[10px]',
            isSavings
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'bg-zinc-800 text-zinc-400',
          )}
        >
          {delta}
        </span>
      </div>
    </div>
  );
}

function MaterialCard({
  material,
  selected,
  onSelect,
  onInspectTexture,
  onUploadTexture,
  onRemoveTexture,
}: {
  material: MaterialInfo;
  selected: boolean;
  onSelect: () => void;
  onInspectTexture: (tex: MaterialInfo['textures'][number]) => void;
  onUploadTexture: (slot: TextureSlot) => void;
  onRemoveTexture: (slot: TextureSlot) => void;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border transition-colors',
        selected
          ? 'border-indigo-500/60 bg-indigo-500/5'
          : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700',
      )}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className="flex cursor-pointer items-center justify-between p-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="h-4 w-4 shrink-0 rounded border border-zinc-700"
            style={{ backgroundColor: material.baseColorHex }}
          />
          <span className="truncate font-semibold text-zinc-200">{material.name}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {material.textures.length > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              <ImageIcon className="h-2.5 w-2.5" />
              {material.textures.length}
            </span>
          )}
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {material.alphaMode}
          </span>
        </div>
      </div>

      {/* Vista compacta cuando no está expandido */}
      {!selected && (
        <div className="space-y-1 px-2.5 pb-2.5 text-[11px]">
          <div className="flex justify-between text-zinc-400">
            <span>Metallic / Roughness</span>
            <span className="font-mono text-zinc-200">
              {material.metallic.toFixed(2)} / {material.roughness.toFixed(2)}
            </span>
          </div>
        </div>
      )}

      {/* Editor PBR en vivo cuando está seleccionado */}
      {selected && (
        <div className="space-y-3 border-t border-zinc-800/80 p-2.5 text-[11px]">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950/60 px-2 py-1">
              <span className="text-zinc-400">Albedo</span>
              <input
                type="color"
                value={material.baseColorHex}
                onChange={(e) =>
                  viewportBridge.updateMaterial(material.id, { baseColorHex: e.target.value })
                }
                className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
            <label className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950/60 px-2 py-1">
              <span className="text-zinc-400">Emissive</span>
              <input
                type="color"
                value={material.emissiveHex}
                onChange={(e) =>
                  viewportBridge.updateMaterial(material.id, { emissiveHex: e.target.value })
                }
                className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Metallic</span>
              <span className="font-mono text-zinc-200">{material.metallic.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={material.metallic}
              onChange={(e) =>
                viewportBridge.updateMaterial(material.id, { metallic: Number(e.target.value) })
              }
              className="w-full accent-sky-400"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Roughness</span>
              <span className="font-mono text-zinc-200">{material.roughness.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={material.roughness}
              onChange={(e) =>
                viewportBridge.updateMaterial(material.id, { roughness: Number(e.target.value) })
              }
              className="w-full accent-amber-400"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Opacidad</span>
              <span className="font-mono text-zinc-200">{material.opacity.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={material.opacity}
              onChange={(e) =>
                viewportBridge.updateMaterial(material.id, { opacity: Number(e.target.value) })
              }
              className="w-full accent-indigo-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <select
              value={material.alphaMode}
              onChange={(e) =>
                viewportBridge.updateMaterial(material.id, {
                  alphaMode: e.target.value as MaterialInfo['alphaMode'],
                })
              }
              className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200"
            >
              <option value="OPAQUE">OPAQUE</option>
              <option value="MASK">MASK</option>
              <option value="BLEND">BLEND</option>
            </select>

            <label className="flex cursor-pointer items-center gap-1.5 text-zinc-300">
              <input
                type="checkbox"
                checked={material.doubleSided}
                onChange={(e) =>
                  viewportBridge.updateMaterial(material.id, { doubleSided: e.target.checked })
                }
                className="h-3.5 w-3.5 accent-indigo-500"
              />
              <span>Double-Sided</span>
            </label>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Normal Y:</span>
            <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() =>
                  viewportBridge.updateMaterial(material.id, { normalConvention: 'opengl' })
                }
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                  material.normalConvention === 'opengl'
                    ? 'bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                OpenGL (+Y)
              </button>
              <button
                type="button"
                onClick={() =>
                  viewportBridge.updateMaterial(material.id, { normalConvention: 'directx' })
                }
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] font-medium transition-colors',
                  material.normalConvention === 'directx'
                    ? 'bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                DirectX (-Y)
              </button>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-zinc-800 pt-2">
            <div className="text-[10px] font-semibold text-zinc-400 uppercase">
              Canales de Textura
            </div>
            {TEXTURE_SLOTS.map(({ slot, label }) => {
              const tex = material.textures.find((t) => t.slot === slot);
              return (
                <div
                  key={slot}
                  className="flex items-center justify-between gap-1.5 rounded bg-zinc-950/70 px-2 py-1.5 text-[10px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-zinc-300">{label}</span>
                      {tex && tex.width > 0 && (
                        <span
                          className={cn(
                            'rounded px-1 py-0.2 font-mono text-[9px]',
                            tex.isPowerOfTwo
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300',
                          )}
                        >
                          {tex.isPowerOfTwo ? 'POT' : 'NO-POT'}
                        </span>
                      )}
                    </div>
                    {tex ? (
                      <div className="truncate font-mono text-zinc-500">
                        {tex.name} ({tex.width}×{tex.height} · {tex.colorSpace})
                      </div>
                    ) : (
                      <div className="text-zinc-600">Sin asignar</div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {tex && (
                      <button
                        type="button"
                        title="Inspeccionar canales (RGBA/R/G/B/A)"
                        onClick={() => onInspectTexture(tex)}
                        className="rounded p-1 text-indigo-300 hover:bg-zinc-800"
                      >
                        <Search className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title={tex ? 'Reemplazar textura' : 'Cargar textura'}
                      onClick={() => onUploadTexture(slot)}
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                    >
                      <Upload className="h-3 w-3" />
                    </button>
                    {tex && (
                      <button
                        type="button"
                        title="Quitar textura"
                        onClick={() => onRemoveTexture(slot)}
                        className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function AttrBadge({ label, present }: { label: string; present: boolean }) {
  return (
    <span
      className={cn(
        'rounded px-1.5 py-0.5 font-mono text-[10px]',
        present
          ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
          : 'bg-zinc-900 text-zinc-600',
      )}
    >
      {present ? '✓' : '·'} {label}
    </span>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
      <div className="text-[10px] text-zinc-500 uppercase">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100">{value}</div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-zinc-300">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-indigo-500"
      />
    </label>
  );
}

function SpecRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 py-0.5">
      <span className="text-[10px] text-zinc-500 uppercase">{label}</span>
      <span className="text-zinc-200">{value}</span>
    </div>
  );
}
