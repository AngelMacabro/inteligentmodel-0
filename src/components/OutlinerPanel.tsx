import { useMemo, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  EyeOff,
  FolderTree,
  Layers,
  Search,
  X,
} from 'lucide-react';
import { viewportBridge } from '@/engine/viewportBridge';
import { useEditorStore } from '@/store/useEditorStore';
import type { SceneNodeInfo } from '@/types/scene';
import { cn } from '@/lib/utils';

function filterNodes(nodes: SceneNodeInfo[], query: string): SceneNodeInfo[] {
  if (!query) return nodes;
  const q = query.toLowerCase();
  const result: SceneNodeInfo[] = [];

  for (const node of nodes) {
    const filteredChildren = filterNodes(node.children, q);
    if (node.name.toLowerCase().includes(q) || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren,
      });
    }
  }
  return result;
}

function collectGroupIds(nodes: SceneNodeInfo[], out: Set<string> = new Set()): Set<string> {
  for (const node of nodes) {
    if (node.children.length > 0) {
      out.add(node.id);
      collectGroupIds(node.children, out);
    }
  }
  return out;
}

function NodeRow({
  node,
  depth,
  collapsedIds,
  forceExpand,
  onToggleCollapse,
}: {
  node: SceneNodeInfo;
  depth: number;
  collapsedIds: Set<string>;
  forceExpand: boolean;
  onToggleCollapse: (id: string) => void;
}) {
  const selectedNodeId = useEditorStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useEditorStore((s) => s.setSelectedNodeId);
  const toggleNodeVisibility = useEditorStore((s) => s.toggleNodeVisibility);

  const isSelected = selectedNodeId === node.id;
  const hasChildren = node.children.length > 0;
  const isCollapsed = !forceExpand && collapsedIds.has(node.id);

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setSelectedNodeId(node.id)}
        onDoubleClick={() => {
          setSelectedNodeId(node.id);
          viewportBridge.frameNode(node.id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedNodeId(node.id);
          }
        }}
        title="Doble click para enfocar nodo en el viewport"
        style={{ paddingLeft: `${depth * 14 + 4}px` }}
        className={cn(
          'group flex h-7 cursor-pointer items-center justify-between rounded px-1.5 text-xs transition-colors',
          isSelected
            ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-inset ring-indigo-500/40'
            : 'text-zinc-300 hover:bg-zinc-800/70',
          !node.visible && 'opacity-50',
        )}
      >
        <div className="flex min-w-0 items-center gap-1">
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(node.id);
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="inline-block w-4 shrink-0" />
          )}

          {node.type === 'Mesh' ? (
            <Box className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
          ) : (
            <FolderTree className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
          )}
          <span className="truncate font-medium">{node.name}</span>

          {(node.hasNegativeScale || node.hasNonUniformScale) && (
            <span
              title={
                node.hasNegativeScale
                  ? `Escala negativa (${node.scale.join(', ')})`
                  : `Escala distinta de 1.0 (${node.scale.join(', ')})`
              }
              className={cn(
                'ml-1 h-1.5 w-1.5 shrink-0 rounded-full',
                node.hasNegativeScale ? 'bg-rose-400' : 'bg-amber-400',
              )}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {node.triangleCount > 0 && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {node.triangleCount.toLocaleString()} tris
            </span>
          )}
          <button
            type="button"
            title={node.visible ? 'Ocultar nodo' : 'Mostrar nodo'}
            onClick={(e) => {
              e.stopPropagation();
              toggleNodeVisibility(node.id);
            }}
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200"
          >
            {node.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {!isCollapsed &&
        node.children.map((child) => (
          <NodeRow
            key={child.id}
            node={child}
            depth={depth + 1}
            collapsedIds={collapsedIds}
            forceExpand={forceExpand}
            onToggleCollapse={onToggleCollapse}
          />
        ))}
    </div>
  );
}

export function OutlinerPanel() {
  const sceneReport = useEditorStore((s) => s.sceneReport);
  const [search, setSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  const filteredNodes = useMemo(
    () => (sceneReport ? filterNodes(sceneReport.nodes, search.trim()) : []),
    [sceneReport, search],
  );

  const allGroupIds = useMemo(
    () => (sceneReport ? collectGroupIds(sceneReport.nodes) : new Set<string>()),
    [sceneReport],
  );

  const allCollapsed = allGroupIds.size > 0 && collapsedIds.size >= allGroupIds.size;

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set());
    } else {
      setCollapsedIds(new Set(allGroupIds));
    }
  };

  return (
    <aside className="flex h-full flex-col bg-zinc-950">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-zinc-800 px-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-zinc-300 uppercase">
          <Layers className="h-3.5 w-3.5 text-indigo-400" />
          <span>Outliner</span>
        </div>
        <div className="flex items-center gap-1.5">
          {sceneReport && (
            <span className="font-mono text-[11px] text-zinc-500">
              {sceneReport.meshCount} mallas
            </span>
          )}
          {allGroupIds.size > 0 && (
            <button
              type="button"
              onClick={toggleExpandAll}
              title={allCollapsed ? 'Expandir todo' : 'Colapsar todo'}
              className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Buscador de nodos */}
      <div className="border-b border-zinc-800/80 p-1.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar nodo..."
            className="h-7 w-full rounded border border-zinc-800 bg-zinc-900/70 pr-7 pl-7 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-1.5 rounded p-0.5 text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {!sceneReport || filteredNodes.length === 0 ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-xs text-zinc-500">
            {search ? 'Ningún nodo coincide con la búsqueda' : 'Sin nodos en la escena'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredNodes.map((node) => (
              <NodeRow
                key={node.id}
                node={node}
                depth={0}
                collapsedIds={collapsedIds}
                forceExpand={search.trim().length > 0}
                onToggleCollapse={toggleCollapse}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
