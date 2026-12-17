import { useEffect } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { InspectorPanel } from '@/components/InspectorPanel';
import { OutlinerPanel } from '@/components/OutlinerPanel';
import { StatusBar } from '@/components/StatusBar';
import { TextureInspectorModal } from '@/components/TextureInspectorModal';
import { TopBar } from '@/components/TopBar';
import { ViewportPanel } from '@/components/ViewportPanel';
import { useEditorStore } from '@/store/useEditorStore';
import { workerClient } from '@/workers/workerClient';

export function App() {
  useEffect(() => {
    let cancelled = false;
    const { setWorkerState } = useEditorStore.getState();
    setWorkerState('initializing');

    workerClient
      .checkCapabilities()
      .then((capabilities) => {
        if (cancelled) return;
        const ok = capabilities.gltfTransformReady && capabilities.meshoptReady;
        setWorkerState(
          ok ? 'ready' : 'error',
          capabilities,
          ok ? null : 'WASM o glTF-Transform no disponible en el worker',
        );
      })
      .catch((error) => {
        if (cancelled) return;
        setWorkerState(
          'error',
          null,
          error instanceof Error ? error.message : 'Error inicializando worker',
        );
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <TopBar />

      <main className="min-h-0 flex-1">
        <Group orientation="horizontal" className="h-full w-full">
          <Panel defaultSize="18%" minSize="12%" maxSize="32%">
            <OutlinerPanel />
          </Panel>

          <Separator className="w-1 bg-zinc-800 transition-colors hover:bg-indigo-500 data-[separator=active]:bg-indigo-500" />

          <Panel defaultSize="56%" minSize="35%">
            <ViewportPanel />
          </Panel>

          <Separator className="w-1 bg-zinc-800 transition-colors hover:bg-indigo-500 data-[separator=active]:bg-indigo-500" />

          <Panel defaultSize="26%" minSize="18%" maxSize="40%">
            <InspectorPanel />
          </Panel>
        </Group>
      </main>

      <StatusBar />
      <TextureInspectorModal />
    </div>
  );
}

export default App;
