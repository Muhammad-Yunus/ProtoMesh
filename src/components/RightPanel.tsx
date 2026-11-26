import { useRef, useState } from 'react';
import {
  Box,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Filter,
  Info,
  Layers,
  LayoutGrid,
  ListChecks,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ModelRecord, ModelSummary, TopologyStats } from '../types/protomesh.ts';

interface RightPanelProps {
  activeTab: 'assets' | 'property';
  onChangeTab: (tab: 'assets' | 'property') => void;
  models: ModelSummary[];
  activeModel: ModelRecord | null;
  topologyStats: TopologyStats | null;
  isGenerating: boolean;
  generatingElapsedSec: number;
  onCancelGeneration: () => void;
  onSelectModel: (id: number) => void;
  onUpload3DFile: (file: File) => void;
  favoritesOnly: boolean;
  onToggleFavoritesOnly: () => void;
  topologyFilter: string | null;
  onChangeTopologyFilter: (topo: string | null) => void;
  onBatchDeleteModels: (ids: number[]) => void;
  onRenameModel: (id: number, title: string) => void;
  hiddenPartNames: string[];
  onTogglePartVisibility: (partName: string) => void;
  isLoadingModels: boolean;
}

export function RightPanel({
  activeTab,
  onChangeTab,
  models = [],
  activeModel,
  topologyStats,
  isGenerating,
  generatingElapsedSec,
  onCancelGeneration,
  onSelectModel,
  onUpload3DFile,
  favoritesOnly,
  onToggleFavoritesOnly,
  topologyFilter,
  onChangeTopologyFilter,
  onBatchDeleteModels,
  onRenameModel,
  hiddenPartNames = [],
  onTogglePartVisibility,
  isLoadingModels,
}: RightPanelProps) {
  const modelFileRef = useRef<HTMLInputElement | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  return (
    <aside className="flex h-full w-full lg:w-[276px] shrink-0 flex-col rounded-2xl bg-[#1a1b21] border border-white/[0.06] overflow-hidden">
      {/* Top 2-Tab Header (Assets / Property matching Screenshots 1–4) */}
      <div className="grid grid-cols-2 bg-[#14151b] border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => onChangeTab('assets')}
          className={`flex h-11 items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors rounded-tl-2xl ${
            activeTab === 'assets'
              ? 'bg-white text-[#121318]'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Box className="h-4 w-4" />
          <span>Assets</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('property')}
          className={`flex h-11 items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors rounded-tr-2xl ${
            activeTab === 'property'
              ? 'bg-white text-[#121318]'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Layers className="h-4 w-4" />
          <span>Property</span>
        </button>
      </div>

      {activeTab === 'assets' ? (
        <div className="flex flex-1 flex-col overflow-hidden p-3">
          {/* Toolbar: Grid / Favorites / Filter + Manage */}
          <div className="relative flex items-center justify-between mb-3">
            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-full bg-[#24252e] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
                  title="Toggle Grid / List View"
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    viewMode === 'grid'
                      ? 'bg-white text-[#121318]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onToggleFavoritesOnly}
                  title="Favorites Filter"
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    favoritesOnly
                      ? 'bg-[#f5c518] text-[#121318]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Star className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setFilterMenuOpen((v) => !v)}
                title="Filter by Topology"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  topologyFilter
                    ? 'bg-[#5c5ce6] text-white'
                    : 'bg-[#24252e] text-zinc-300 hover:text-white'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setManageMode((v) => !v);
                setSelectedIds([]);
              }}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                manageMode
                  ? 'bg-[#5c5ce6] text-white'
                  : 'bg-[#24252e] text-zinc-300 hover:text-white'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              <span>{manageMode ? 'Done' : 'Manage'}</span>
            </button>

            {filterMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-44 rounded-xl border border-white/10 bg-[#14151b] p-1 shadow-2xl z-20">
                {[
                  { label: 'All Topologies', val: null },
                  { label: 'Triangle Meshes', val: 'Triangle' },
                  { label: 'Quad Meshes', val: 'Quad' },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      onChangeTopologyFilter(opt.val);
                      setFilterMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                      topologyFilter === opt.val
                        ? 'bg-[#5c5ce6] text-white'
                        : 'text-zinc-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {manageMode && selectedIds.length > 0 && (
            <div className="mb-2.5 flex items-center justify-between rounded-xl bg-red-500/15 border border-red-500/30 px-2.5 py-1.5">
              <span className="text-[11px] text-red-200 font-medium">
                {selectedIds.length} selected
              </span>
              <button
                type="button"
                onClick={() => {
                  onBatchDeleteModels(selectedIds);
                  setSelectedIds([]);
                  setManageMode(false);
                }}
                className="flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500"
              >
                <Trash2 className="h-3 w-3" />
                <span>Delete</span>
              </button>
            </div>
          )}

          {/* Assets Grid / List */}
          <div className="flex-1 overflow-y-auto proto-scroll pr-0.5">
            <input
              ref={modelFileRef}
              type="file"
              accept=".obj,.stl,.glb,.gltf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUpload3DFile(file);
                e.target.value = '';
              }}
            />

            <div className={viewMode === 'grid' ? 'grid grid-cols-2 gap-2.5' : 'space-y-2'}>
              {/* Upload 3D Model Card (Always First Tile) */}
              <button
                type="button"
                onClick={() => modelFileRef.current?.click()}
                className={`group flex flex-col items-center justify-center rounded-xl bg-checkerboard border border-white/[0.07] hover:border-[#5c5ce6] transition-colors text-center p-2.5 ${
                  viewMode === 'grid' ? 'aspect-square' : 'h-20 flex-row gap-3 justify-start px-3'
                }`}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#5c5ce6] text-white shadow-md group-hover:scale-105 transition-transform">
                  <Upload className="h-4 w-4" />
                </div>
                <div className={viewMode === 'grid' ? 'mt-2' : 'text-left'}>
                  <p className="text-[11px] font-semibold text-zinc-200 leading-tight">
                    Upload 3D Model
                  </p>
                  <p className="mt-0.5 text-[10px] text-zinc-500 leading-tight">
                    OBJ, STL, GLB
                    <br />
                    Size ≤ 150MB
                  </p>
                </div>
              </button>

              {/* Generating Live Progress Card (Screenshot 2) */}
              {isGenerating && (
                <div className="relative flex aspect-square flex-col items-center justify-center rounded-xl border border-[#5c5ce6]/70 bg-[#14151c] p-2 text-center">
                  <button
                    type="button"
                    onClick={onCancelGeneration}
                    title="Cancel generation"
                    className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-zinc-300 hover:bg-red-500 hover:text-white transition-colors"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                  <div className="h-2.5 w-2.5 rounded-full bg-zinc-400 mb-2" />
                  <p className="text-xs font-medium text-zinc-200">Generating...</p>
                  <p className="mt-0.5 text-[11px] text-zinc-500 font-mono-tabular">
                    {generatingElapsedSec}s
                  </p>
                </div>
              )}

              {/* Persisted PostgreSQL Models */}
              {models.map((item) => {
                const isActive = activeModel?.id === item.id;
                const isSelected = selectedIds.includes(item.id);

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (manageMode) toggleSelectId(item.id);
                      else onSelectModel(item.id);
                    }}
                    className={`group relative cursor-pointer overflow-hidden rounded-xl border transition-all ${
                      viewMode === 'grid' ? 'aspect-square' : 'flex h-16 items-center gap-2.5 p-2'
                    } ${
                      isActive
                        ? 'border-[#5c5ce6] ring-1 ring-[#5c5ce6] bg-[#20212b]'
                        : 'border-white/[0.08] bg-[#14151b] hover:border-white/25'
                    }`}
                  >
                    <img
                      src={item.previewImageDataUrl || item.sourceImageDataUrl || ''}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className={
                        viewMode === 'grid'
                          ? 'h-full w-full object-cover bg-[#1c1d24]'
                          : 'h-12 w-12 shrink-0 rounded-lg object-cover bg-[#1c1d24]'
                      }
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />

                    {/* Info / Manage overlay */}
                    {viewMode === 'grid' ? (
                      <>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-2 pt-5">
                          <p className="truncate text-[11px] font-medium text-white">
                            {item.title}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectModel(item.id);
                            onChangeTab('property');
                          }}
                          title="Inspect Properties"
                          className="absolute bottom-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-zinc-200 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Info className="h-3 w-3" />
                        </button>
                      </>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-zinc-100">{item.title}</p>
                        <p className="text-[10px] text-zinc-400 font-mono-tabular">
                          {item.topologyType} · {item.facesCount.toLocaleString()} faces
                        </p>
                      </div>
                    )}

                    {manageMode && (
                      <div
                        className={`absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full border ${
                          isSelected
                            ? 'border-[#5c5ce6] bg-[#5c5ce6] text-white'
                            : 'border-white/40 bg-black/50 text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!isLoadingModels && models.length === 0 && !isGenerating && (
              <p className="mt-4 px-2 text-center text-[11px] text-zinc-500 leading-relaxed">
                No saved 3D assets in this view yet. Upload a 2D component photo or 3D mesh to begin.
              </p>
            )}
          </div>
        </div>
      ) : (
        /* Property Inspector Tab */
        <div className="flex-1 overflow-y-auto proto-scroll p-3.5 space-y-3.5 text-xs">
          {!activeModel && !topologyStats ? (
            <div className="flex h-full flex-col items-center justify-center text-center px-4 py-12">
              <Layers className="h-7 w-7 text-zinc-500 mb-2" />
              <p className="text-xs font-medium text-zinc-300">No Active 3D Mesh</p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Generate or select an asset to inspect topology, manifold status, and dimensions.
              </p>
            </div>
          ) : (
            <>
              {/* Model Title Editor */}
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Model Name</label>
                {activeModel ? (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={editingTitle ?? activeModel.title}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      className="flex-1 rounded-lg bg-[#23242c] px-2.5 py-1.5 text-xs text-white border border-white/[0.06] focus:outline-none focus:border-[#5c5ce6]"
                    />
                    {editingTitle !== null && editingTitle !== activeModel.title && (
                      <button
                        type="button"
                        onClick={() => {
                          onRenameModel(activeModel.id, editingTitle);
                          setEditingTitle(null);
                        }}
                        className="rounded-lg bg-[#5c5ce6] px-2.5 text-[11px] font-semibold text-white"
                      >
                        Save
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs font-medium text-zinc-200">Preview Mesh</p>
                )}
              </div>

              {/* Topology Metrics */}
              {topologyStats && (
                <div className="rounded-xl bg-[#22232b] border border-white/[0.05] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Topology</span>
                    <span className="font-semibold text-white">{topologyStats.topologyType}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Faces</span>
                    <span className="font-mono-tabular text-zinc-100">
                      {topologyStats.faces.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Vertices</span>
                    <span className="font-mono-tabular text-zinc-100">
                      {topologyStats.vertices.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Edges</span>
                    <span className="font-mono-tabular text-zinc-100">
                      {topologyStats.edges.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Manifold</span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        topologyStats.isWatertight ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {topologyStats.isWatertight ? 'Watertight' : `${topologyStats.boundaryEdges} open`}
                    </span>
                  </div>
                </div>
              )}

              {/* Bounding Dimensions */}
              {topologyStats && (
                <div className="rounded-xl bg-[#22232b] border border-white/[0.05] p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-zinc-300">Physical Dimensions</p>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-[#16171d] p-1.5">
                      <p className="text-[10px] text-zinc-500">Width X</p>
                      <p className="font-mono-tabular text-xs text-white">
                        {topologyStats.dimensionsMm.x} mm
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#16171d] p-1.5">
                      <p className="text-[10px] text-zinc-500">Height Y</p>
                      <p className="font-mono-tabular text-xs text-white">
                        {topologyStats.dimensionsMm.y} mm
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#16171d] p-1.5">
                      <p className="text-[10px] text-zinc-500">Depth Z</p>
                      <p className="font-mono-tabular text-xs text-white">
                        {topologyStats.dimensionsMm.z} mm
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-zinc-400">Est. Volume</span>
                    <span className="font-mono-tabular text-zinc-200">
                      {topologyStats.dimensionsMm.volumeCm3} cm³
                    </span>
                  </div>
                </div>
              )}

              {/* Parts Hierarchy */}
              {topologyStats && topologyStats.parts.length > 0 && (
                <div className="rounded-xl bg-[#22232b] border border-white/[0.05] p-3 space-y-2">
                  <p className="text-[11px] font-semibold text-zinc-300">
                    Parts ({topologyStats.parts.length})
                  </p>
                  <div className="space-y-1.5">
                    {topologyStats.parts.map((part) => {
                      const isHidden = hiddenPartNames.includes(part.name);
                      return (
                        <div
                          key={part.id}
                          className="flex items-center justify-between rounded-lg bg-[#16171d] px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-medium text-zinc-200">
                              {part.name}
                            </p>
                            <p className="text-[10px] text-zinc-500 font-mono-tabular">
                              {part.faces.toLocaleString()} faces
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onTogglePartVisibility(part.name)}
                            className="text-zinc-400 hover:text-white"
                            title={isHidden ? 'Show part' : 'Hide part'}
                          >
                            {isHidden ? (
                              <EyeOff className="h-3.5 w-3.5 text-zinc-500" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
