import { ENGINE_EXPORT_PROFILES } from '@/pipeline/exporters/profiles';
import { useEditorStore } from '@/store/useEditorStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function StatusBar() {
  const fps = useEditorStore((s) => s.fps);
  const sceneReport = useEditorStore((s) => s.sceneReport);
  const irSummary = useEditorStore((s) => s.irSummary);
  const exportTarget = useEditorStore((s) => s.exportTarget);
  const workerStatus = useEditorStore((s) => s.workerStatus);
  const workerCapabilities = useEditorStore((s) => s.workerCapabilities);

  const profile = ENGINE_EXPORT_PROFILES[exportTarget];

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-zinc-800 bg-zinc-950 px-3 text-[11px] text-zinc-400">
      <div className="flex items-center gap-4">
        <span className="font-mono text-zinc-300">{fps} FPS</span>
        {sceneReport && (
          <>
            <span className="hidden items-center gap-1.5 lg:inline-flex">
              <span className="rounded bg-zinc-800 px-1 py-0.2 font-mono text-[10px] text-zinc-300 uppercase">
                {sceneReport.sourceFormat}
              </span>
              <span className="max-w-36 truncate text-zinc-300">{sceneReport.assetName}</span>
            </span>
            <span>
              Vértices:{' '}
              <strong className="font-mono font-medium text-zinc-200">
                {sceneReport.totalVertices.toLocaleString()}
              </strong>
            </span>
            <span>
              Triángulos:{' '}
              <strong className="font-mono font-medium text-zinc-200">
                {sceneReport.totalTriangles.toLocaleString()}
              </strong>
            </span>
            <span className="hidden sm:inline">
              VRAM est.:{' '}
              <strong className="font-mono font-medium text-zinc-200">
                {formatBytes(sceneReport.estimatedVramBytes)}
              </strong>
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-4">
        {irSummary.status === 'ready' && (
          <span className="hidden text-emerald-400 xl:inline">
            IR glTF 2.0 listo ({formatBytes(irSummary.byteSize)})
          </span>
        )}
        <span>
          Destino: <strong className="font-medium text-indigo-300">{profile.shortName}</strong>
        </span>
        <span className="hidden md:inline">
          {workerStatus === 'ready' && workerCapabilities
            ? `Worker listo · glTF-Transform + Meshopt WASM (${workerCapabilities.initTimeMs} ms)`
            : workerStatus === 'error'
              ? 'Worker con error'
              : 'Inicializando pipeline WASM...'}
        </span>
      </div>
    </footer>
  );
}
