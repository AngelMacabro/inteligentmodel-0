import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import { viewportBridge } from '@/engine/viewportBridge';
import { useEditorStore } from '@/store/useEditorStore';
import { cn } from '@/lib/utils';

type ChannelView = 'RGBA' | 'R' | 'G' | 'B' | 'A';

const CHANNELS: { id: ChannelView; label: string; hint: string }[] = [
  { id: 'RGBA', label: 'RGBA', hint: 'Color completo' },
  { id: 'R', label: 'R', hint: 'Canal Rojo (ej. AO)' },
  { id: 'G', label: 'G', hint: 'Canal Verde (ej. Roughness / Normal Y)' },
  { id: 'B', label: 'B', hint: 'Canal Azul (ej. Metallic)' },
  { id: 'A', label: 'A', hint: 'Canal Alfa (ej. Opacidad / Smoothness)' },
];

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TextureInspectorModal() {
  const inspectedTexture = useEditorStore((s) => s.inspectedTexture);
  const setInspectedTexture = useEditorStore((s) => s.setInspectedTexture);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [channel, setChannel] = useState<ChannelView>('RGBA');
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    setChannel('RGBA');
    setRenderError(null);
  }, [inspectedTexture?.texture.id]);

  useEffect(() => {
    if (!inspectedTexture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectedTexture(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTexture, setInspectedTexture]);

  useEffect(() => {
    if (!inspectedTexture || !canvasRef.current) return;

    const image = viewportBridge.getTextureImage(inspectedTexture.texture.id);
    if (!image) {
      setRenderError('No hay datos de imagen disponibles en GPU para esta textura.');
      return;
    }

    const rawW =
      'naturalWidth' in image && typeof image.naturalWidth === 'number' && image.naturalWidth > 0
        ? image.naturalWidth
        : 'width' in image && typeof image.width === 'number'
          ? image.width
          : 0;
    const rawH =
      'naturalHeight' in image && typeof image.naturalHeight === 'number' && image.naturalHeight > 0
        ? image.naturalHeight
        : 'height' in image && typeof image.height === 'number'
          ? image.height
          : 0;

    if (rawW <= 0 || rawH <= 0) {
      setRenderError('La imagen aún está cargando o no tiene dimensiones válidas.');
      return;
    }

    const maxPreview = 512;
    const scale = Math.min(1, maxPreview / Math.max(rawW, rawH));
    const drawW = Math.max(1, Math.round(rawW * scale));
    const drawH = Math.max(1, Math.round(rawH * scale));

    const canvas = canvasRef.current;
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    try {
      ctx.clearRect(0, 0, drawW, drawH);
      ctx.drawImage(image as CanvasImageSource, 0, 0, drawW, drawH);

      if (channel !== 'RGBA') {
        const imgData = ctx.getImageData(0, 0, drawW, drawH);
        const data = imgData.data;
        const offset = channel === 'R' ? 0 : channel === 'G' ? 1 : channel === 'B' ? 2 : 3;

        for (let i = 0; i < data.length; i += 4) {
          const val = data[i + offset];
          data[i] = val;
          data[i + 1] = val;
          data[i + 2] = val;
          data[i + 3] = 255;
        }
        ctx.putImageData(imgData, 0, 0);
      }
      setRenderError(null);
    } catch {
      setRenderError('No se pudieron extraer los píxeles de la textura.');
    }
  }, [inspectedTexture, channel]);

  if (!inspectedTexture) return null;

  const { texture, materialName } = inspectedTexture;

  return (
    <div
      onClick={() => setInspectedTexture(null)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <ImageIcon className="h-4 w-4 shrink-0 text-indigo-400" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-zinc-100">{texture.name}</h2>
              <p className="text-[11px] text-zinc-400">
                Material: <span className="text-zinc-200">{materialName}</span> · Slot:{' '}
                <span className="font-mono text-indigo-300">{texture.slot}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInspectedTexture(null)}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Selector de canales */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/50 px-4 py-2">
          <div className="flex items-center gap-1">
            {CHANNELS.map((ch) => (
              <button
                key={ch.id}
                type="button"
                title={ch.hint}
                onClick={() => setChannel(ch.id)}
                className={cn(
                  'rounded px-2.5 py-1 font-mono text-xs font-semibold transition-colors',
                  channel === ch.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-700',
                )}
              >
                {ch.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-400">
            <span>
              {texture.width}×{texture.height} px
            </span>
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[10px]',
                texture.isPowerOfTwo
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300',
              )}
            >
              {texture.isPowerOfTwo ? 'POT' : 'NO-POT'}
            </span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300 uppercase">
              {texture.colorSpace}
            </span>
            <span>VRAM: {formatBytes(texture.estimatedVramBytes)}</span>
          </div>
        </div>

        {/* Lienzo de inspección */}
        <div className="flex flex-1 items-center justify-center overflow-auto bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:16px_16px] p-4">
          {renderError ? (
            <p className="text-xs text-rose-300">{renderError}</p>
          ) : (
            <canvas
              ref={canvasRef}
              className="max-h-[55vh] max-w-full rounded border border-zinc-800 bg-zinc-900 object-contain shadow-lg"
            />
          )}
        </div>
      </div>
    </div>
  );
}
