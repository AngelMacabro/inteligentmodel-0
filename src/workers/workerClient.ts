import type {
  ExportOptions,
  ExportWorkerResult,
  IrSummary,
  OptimizationConfig,
  OptimizationWorkerResult,
  WorkerCapabilities,
  WorkerRequest,
  WorkerResponse,
} from '@/types/scene';

interface PendingRequest {
  resolve: (value: WorkerResponse) => void;
  reject: (reason: Error) => void;
  onProgress?: (stage: string, percent: number) => void;
}

class OptimizerWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingRequest>();
  private counter = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./optimizer.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const entry = this.pending.get(res.id);
        if (!entry) return;

        if (res.type === 'progress') {
          entry.onProgress?.(res.stage, res.percent);
          return;
        }

        this.pending.delete(res.id);
        if (res.type === 'error') {
          entry.reject(new Error(res.message));
        } else {
          entry.resolve(res);
        }
      };
      this.worker.onerror = (event: ErrorEvent) => {
        const err = new Error(event.message || 'Error inesperado en Web Worker');
        for (const entry of this.pending.values()) {
          entry.reject(err);
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private dispatch<T extends WorkerResponse>(
    requestBuilder: (id: string) => WorkerRequest,
    transfer?: Transferable[],
    onProgress?: (stage: string, percent: number) => void,
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = `req_${++this.counter}`;
    const request = requestBuilder(id);

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (res) => resolve(res as T),
        reject,
        onProgress,
      });
      if (transfer && transfer.length > 0) {
        worker.postMessage(request, transfer);
      } else {
        worker.postMessage(request);
      }
    });
  }

  async ping(): Promise<number> {
    const res = await this.dispatch<Extract<WorkerResponse, { type: 'pong' }>>((id) => ({
      id,
      type: 'ping',
    }));
    return res.timestamp;
  }

  async checkCapabilities(): Promise<WorkerCapabilities> {
    const res = await this.dispatch<Extract<WorkerResponse, { type: 'capabilities' }>>((id) => ({
      id,
      type: 'check-capabilities',
    }));
    return res.capabilities;
  }

  async inspectGlb(buffer: ArrayBuffer): Promise<Omit<IrSummary, 'status' | 'error'>> {
    const transferableBuffer = buffer.slice(0);
    const res = await this.dispatch<Extract<WorkerResponse, { type: 'glb-inspected' }>>(
      (id) => ({
        id,
        type: 'inspect-glb',
        buffer: transferableBuffer,
      }),
      [transferableBuffer],
    );
    return res.summary;
  }

  async optimizeGlb(
    buffer: ArrayBuffer,
    config: OptimizationConfig,
    onProgress?: (stage: string, percent: number) => void,
  ): Promise<OptimizationWorkerResult> {
    const transferableBuffer = buffer.slice(0);
    const res = await this.dispatch<Extract<WorkerResponse, { type: 'optimized' }>>(
      (id) => ({
        id,
        type: 'optimize-glb',
        buffer: transferableBuffer,
        config,
      }),
      [transferableBuffer],
      onProgress,
    );
    return res.result;
  }

  async exportForEngine(
    buffer: ArrayBuffer,
    lodBuffers: { level: number; buffer: ArrayBuffer }[],
    options: ExportOptions,
    onProgress?: (stage: string, percent: number) => void,
  ): Promise<ExportWorkerResult> {
    const clonedMain = buffer.slice(0);
    const clonedLods = lodBuffers.map((item) => ({
      level: item.level,
      buffer: item.buffer.slice(0),
    }));
    const transferables: Transferable[] = [
      clonedMain,
      ...clonedLods.map((item) => item.buffer),
    ];

    const res = await this.dispatch<Extract<WorkerResponse, { type: 'exported' }>>(
      (id) => ({
        id,
        type: 'export-engine',
        buffer: clonedMain,
        lodBuffers: clonedLods,
        options,
      }),
      transferables,
      onProgress,
    );
    return res.result;
  }

  cancelActiveJobs(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const abortErr = new Error('Optimización cancelada por el usuario');
    abortErr.name = 'AbortError';
    for (const entry of this.pending.values()) {
      entry.reject(abortErr);
    }
    this.pending.clear();
  }

  terminate(): void {
    this.cancelActiveJobs();
  }
}

export const workerClient = new OptimizerWorkerClient();
