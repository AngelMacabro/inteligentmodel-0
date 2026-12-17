import { useRef } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Cpu,
  Loader2,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { filesToVirtualInputs } from '@/engine/loaders/fileResolver';
import { EXPORT_TARGET_LIST } from '@/pipeline/exporters/profiles';
import { useEditorStore } from '@/store/useEditorStore';
import { cn } from '@/lib/utils';

export function TopBar() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const exportTarget = useEditorStore((s) => s.exportTarget);
  const setExportTarget = useEditorStore((s) => s.setExportTarget);
  const workerStatus = useEditorStore((s) => s.workerStatus);
  const workerCapabilities = useEditorStore((s) => s.workerCapabilities);
  const workerError = useEditorStore((s) => s.workerError);
  const sceneReport = useEditorStore((s) => s.sceneReport);
  const isLoadingAsset = useEditorStore((s) => s.isLoadingAsset);
  const requestImportFiles = useEditorStore((s) => s.requestImportFiles);
  const requestResetDemo = useEditorStore((s) => s.requestResetDemo);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      requestImportFiles(filesToVirtualInputs(files));
    }
    event.target.value = '';
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-950 px-3">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
            <Box className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-zinc-100">
              <span>IntelligentModels</span>
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                3D
              </span>
            </div>
            <p className="text-[11px] text-zinc-500">Inspector &amp; Engine Optimizer</p>
          </div>
        </div>

        <div className="h-5 w-px bg-zinc-800" />

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".glb,.gltf,.bin,.fbx,.obj,.mtl,.stl,.zip,.png,.jpg,.jpeg,.webp,.tga,.bmp"
          onChange={handleFileChange}
          className="hidden"
        />

        <button
          type="button"
          disabled={isLoadingAsset}
          onClick={() => fileInputRef.current?.click()}
          title="Importar modelos (.glb, .gltf, .fbx, .obj+.mtl, .stl o .zip)"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-600/20 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-600/30 disabled:cursor-wait disabled:opacity-60"
        >
          {isLoadingAsset ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          <span>Importar 3D</span>
        </button>

        {sceneReport && (
          <div className="hidden items-center gap-1.5 lg:flex">
            <span className="max-w-44 truncate text-xs font-medium text-zinc-300">
              {sceneReport.assetName}
            </span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 uppercase">
              {sceneReport.sourceFormat}
            </span>
            {sceneReport.sourceFormat !== 'demo' && (
              <button
                type="button"
                onClick={requestResetDemo}
                title="Volver a la escena de calibración PBR"
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Demo</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-0.5 md:flex">
          <span className="px-2 text-[11px] font-medium text-zinc-500">Motor:</span>
          {EXPORT_TARGET_LIST.map((profile) => {
            const active = exportTarget === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => setExportTarget(profile.id)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200',
                )}
              >
                {profile.shortName}
              </button>
            );
          })}
        </div>

        <div
          title={
            workerError ??
            (workerCapabilities
              ? `glTF-Transform: ${workerCapabilities.gltfTransformReady ? 'OK' : 'No'} | Meshopt WASM: ${workerCapabilities.meshoptReady ? 'OK' : 'No'} | OffscreenCanvas: ${workerCapabilities.offscreenCanvasSupported ? 'OK' : 'No'}`
              : 'Inicializando Web Worker 3D...')
          }
          className={cn(
            'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium',
            workerStatus === 'ready' &&
              'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
            workerStatus === 'initializing' &&
              'border-zinc-700 bg-zinc-900 text-zinc-300',
            workerStatus === 'busy' &&
              'border-amber-500/30 bg-amber-500/10 text-amber-300',
            workerStatus === 'error' &&
              'border-rose-500/30 bg-rose-500/10 text-rose-300',
          )}
        >
          {workerStatus === 'initializing' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {workerStatus === 'ready' && <CheckCircle2 className="h-3.5 w-3.5" />}
          {workerStatus === 'busy' && <Cpu className="h-3.5 w-3.5 animate-pulse" />}
          {workerStatus === 'error' && <AlertTriangle className="h-3.5 w-3.5" />}
          <span>
            {workerStatus === 'ready' && 'Worker WASM listo'}
            {workerStatus === 'initializing' && 'Cargando WASM...'}
            {workerStatus === 'busy' && 'Procesando...'}
            {workerStatus === 'error' && 'Error Worker'}
          </span>
        </div>
      </div>
    </header>
  );
}
